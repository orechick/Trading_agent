# Algorithm notes for the four adopted families

Written 2026-12-22. Purpose: implementation reference for `pso`, `cem`, `schur_hrp`, `ml_ensemble`.

Labels used below:
- **[paper]** is stated in the paper, which was opened and read.
- **[ours]** is a suggestion for this app. It has no support from the paper and must earn its place in the backtest.

Read this first:

1. **Neither optimiser paper is about portfolios.** 2608.11258 tests benchmark functions and two engineering problems. 2610.01319 is a robotics paper (navigation and pushing). Using them for weights is our transfer, not a published result.
2. **Do not use PSO or CEM on a convex problem.** Long-only min-variance and mean-variance with caps are convex, and the existing `projectCapped` gradient loop already solves them. A metaheuristic can only match that answer, slower. Use them where the objective is not convex: cardinality limits, minimum position size, fixed fees, drawdown.
3. All four papers are single-version arXiv preprints as read. 2611.12389 carries an ICAIF '26 conference notice.

---

## 1. `pso`: Adaptive Hybrid PSO (AHPSO), arXiv 2608.11258

### Update rules [paper]

```
v_i <- w*v_i + c1*r1*(p_i - x_i) + c2*r2*(g - x_i)      r1, r2 ~ U(0,1), fresh each iteration   (1)
x_i <- x_i + v_i                                                                                (2)
D(t)     = (1/d) * sum_j std_j(t)          population std (divide by N) of particle positions   (4)
alpha(t) = a_min + (1 - a_min) / (1 + exp(k * (D(t)/D(0) - tau)))                               (5)
x_i <- x_i + alpha(t) * GD_step(x_i)       GD_step already includes the minus sign              (6)
df/dx_j ~ (f(x + eps e_j) - f(x - eps e_j)) / (2 eps)      eps = 1e-8                           (7)
```

The recommended `GD_step` is Adadelta, with rho = 0.95 and eps = 1e-6. The paper does not print its update. The standard form, per particle and per dimension, is:

```
Eg2 <- rho*Eg2 + (1-rho)*grad^2
dx   = -sqrt(Edx2 + eps) / sqrt(Eg2 + eps) * grad
Edx2 <- rho*Edx2 + (1-rho)*dx^2
```

### Defaults [paper]

| Parameter | Value |
|---|---|
| Particles, iterations | 30, 500 |
| Inertia w | linear 0.9 to 0.4 |
| c1, c2 | 2.0, 2.0 |
| a_min, tau, k | 0.1, 0.3, 5 |
| Stable tau range | 0.2 to 0.4 (4 functions, 15 runs each) |
| Other optimisers | Adam/Nadam b1 0.9, b2 0.999; learning rate 0.01 unimodal, 0.001 multimodal |

**Discrepancy in the paper.** The text says alpha is about 0.2 at D/D0 = 0.4 and about 0.9 at 0.2. Equation (5) with k = 5 and tau = 0.3 actually gives **0.44 and 0.66**. It starts at 0.13 when D/D0 = 1 and tops out at 0.84 when D = 0. Implement the equation, and do not write a test against the prose numbers.

### Constraints

- [paper] Only a quadratic penalty with lambda = 1e6, used for the engineering problems. Nothing on a simplex, caps or cardinality.
- [ours] After (2) and again after (6), project with `projectCapped(x, caps)`. This handles budget, long-only and caps exactly, so no penalty is needed for them.
- [ours] For cardinality K, keep the K largest weights, set the other caps to 0, then project again. Check first that the K caps sum to at least 1.
- [ours] Zero the velocity in dimensions where projection moved the particle, otherwise velocities build up against the boundary. Clamp |v_j| to about 0.2 × cap_j.

### Edge cases

- D(0) = 0, when all particles start equal: set alpha = a_min and skip the division. [ours]
- Finite differences step off the simplex. Differentiate the unprojected objective, then project the updated point. [ours]
- eps = 1e-8 is noisy in float64 when the objective is a statistic over many daily returns. Try 1e-5. [ours]
- **Use analytic gradients when the objective has them.** For `mu'x - lambda/2 x'Σx` the gradient is one matrix-vector product, which removes the 2d finite-difference cost that causes the paper's negative result. [ours]
- Top-K selection makes the objective discontinuous, and the paper warns that gradients mislead on such landscapes. Apply the gradient only within the current support. [ours]
- Seed the generator from `specKey` plus the rebalance date. Without this, backtests are not reproducible. [ours]
- Put equal weight, inverse-vol and the convex solution in the initial swarm, so the best particle never scores below them in-sample. [ours]

### Reported limitations [paper]

- **With equal evaluation budgets, plain PSO wins 21 of 40 configurations (52.5%), AHPSO wins 8 (20%), and 11 are ties** (Friedman p = 7.0e-5). Average rank is 2.60 for PSO and 3.88 for AHPSO.
- The favourable result, rank 1 of 9, holds only when iterations are matched, which gives AHPSO up to 61 times more evaluations.
- Finite differences cost 2d evaluations per particle per iteration, about 20 times slower at d = 10 and 50 times at d = 30.
- Nothing above d = 30 was tested. CMA-ES had the best mean on both engineering problems (Table VIII).
- tau was tuned on the same benchmark suite.

**Consequence [ours].** Keep d at or below about 30 by preselecting assets. Offer `gradient: off` as a pool variant with the same evaluation budget, so our own data decides.

---

## 2. `cem`: Tiered Cross-Entropy Method (TierCEM), arXiv 2610.01319

### Algorithm [paper]

Constraints are margins `m_n(x)`, satisfied when `m_n(x) > 0`, ordered from highest to lowest priority.

```
init mu, Sigma
for i in 1..I:
    sample K candidates from N(mu, Sigma);  S0 = all;  n = 1
    while n <= N:
        Sn = { k in S(n-1) : m_n(k) > 0 }
        if Sn is empty: break                      # keep S(n-1)
        n += 1
    r = min(n, N)                                  # blocking tier, or the last tier if all passed
    rank S(n-1) by m_r, descending
    elites = top ell of that set
    refit mu, Sigma to the elites
return best elite of the final iteration
```

No weights are needed between constraints. If tier n* blocks, elites are the smallest violators of n* among candidates that satisfy every higher tier. If nothing blocks, the lowest tier acts as the objective, so **put the return or utility objective last**.

### Defaults [paper]

| Parameter | Value |
|---|---|
| Samples K | 1200 |
| Elites ell | 24 (2%) |
| Iterations | 10 |
| Initial variance scale | 1.0 |

The paper gives no smoothing factor and just cites the standard CEM refit. Its search is fragile: over 5 seeds, many single-parameter changes reached the goal in 0 of 5 runs. Variance 0.75 reached 2/5 for one ordering and 0/5 for the other, while 1.00 reached 5/5 for both. Do not treat these values as portable.

### Portfolio mapping [ours]

- Sample raw z of length d with a **diagonal** Sigma, then `x = projectCapped(z, caps)`. With 24 elites a full covariance at d = 30 is rank-deficient.
- Refit to the projected x, not to z. Smooth with `mu <- 0.7*mu_elite + 0.3*mu`, and the same for sigma.
- Floor sigma at about 0.005 early, decaying to 0, so the search does not collapse too soon.
- Budget, long-only and caps are handled by projection and are not tiers. Suggested tiers:
  1. Trailing CVaR95 or max drawdown below the limit for the risk level
  2. Volatility below target
  3. Turnover from current weights below the limit
  4. Objective: `m_N = utility`. This tier is only ranked. Do not filter it at > 0, or a period with negative utility becomes a "violation".
- A smaller budget is reasonable for a daily job: K = 300 to 400, 30 to 40 elites, 15 to 20 iterations. Validate against the convex optimum on a min-variance problem.

### Edge cases

- Fewer than ell candidates survive: the paper takes what remains. With 1 or 2 survivors sigma collapses. If there are fewer than about 10, keep the old sigma, or fill up with the best of the previous tier. [ours]
- The result can violate a constraint. Return `blockedTier` with the weights and show it in the UI. [ours]
- A tier that is always satisfiable by doing nothing causes stalling: in the paper, putting the task last gave 0 of 10 seeds reaching the goal. The portfolio analogue is a turnover limit placed too high, which freezes the portfolio. [ours, by analogy]
- `m > 0` is strict. For limits that can be met exactly use `m = limit - value + 1e-9`. [ours]
- Keep the best-so-far candidate under the same lexicographic order. The final-iteration elite can be worse. [ours]

### Reported limitations [paper]

- Priorities are preserved among **sampled** candidates only. Higher-priority violations still occurred in some geometries, for example 2 of 10 seeds with two overlapping disks.
- On Push-T, tuned weighted CEM reached much lower position error (13.70 against 45.32 px) while violating constraints more often. Strict ordering costs objective value.

---

## 3. `schur_hrp`: Decoupled Schur Allocation (DSA), arXiv 2612.25190

### Setup [paper]

- Distance `d_ij = sqrt((1 - rho_ij)/2)`, single linkage, then quasi-diagonal ordering as in HRP.
- Tree: the paper's empirical rule uses the dendrogram root for the top split, then midpoint bisection.
- Cluster variance: `u(Q) = diag(Q)^-1 1 / (1' diag(Q)^-1 1)`, `nu(Q) = u'Qu`.

### Recursion F(M, t; g, h) [paper]

`M = [[A, B], [B', D]]`, `t = (tA, tD)`, with g (metric) and h (target) in [0, 1].

```
if scalar v:  return t / v^g
C  = A - g * B D^-1 B'            E  = D - g * B' A^-1 B                       (5)
vA = nu(C)                        vD = nu(E)
aA = 1 - (1-g) * vA/(vA+vD)       aD = 1 - (1-g) * vD/(vA+vD)                  (6)
sA = aA*tA                        sD = aD*tD         # compute both before the next line
bA = sA - h * B D^-1 sD           bD = sD - h * B' A^-1 sA                     (7)
return concat( F(C, bA), F(E, bD) )

w = F(Sigma, 1);   x = w / sum(w)      # normalise once, at the top, only if sum(w) is not 0
```

`g = h = 0` gives HRP on that tree. `g = h = 1` gives unconstrained minimum variance.

### Unit tests [paper values, reproduced by us in Python]

| Input | Expected |
|---|---|
| Σ = [[400,18],[18,1]], g = h = 0.1229033 and 0.2217569 | sum(w) = 0 (portfolio undefined) |
| Σ = diag(1,4), g = h = 0.5 | x = (0.75, 0.25) |
| Any PD Σ, g = h = 1 | equals Σ⁻¹1 / 1'Σ⁻¹1 |
| Any PD Σ, g = h = 0 | sum(w) = 1, all weights positive |
| Any PD Σ, h = 0 | all weights positive |

### Defaults [paper]

500-day covariance window, update every 21 days, gamma grid 0, 0.1, ..., 1. Assets with annualised volatility below 2% are excluded (this removes SHY). Covariance is rescaled to unit mean variance, which does not change the exponential-leaf result. **There is no recommended default gamma**: the best value was chosen after the fact on the evaluation sample.

### Long-only handling: the main design decision

- [paper] h = 0 is strictly long-only for every g. The paper reports **no** volatility result for that edge.
- [ours, checked numerically] **Do not use h = 0 with a large g as a "long-only Schur" portfolio.** In our toy simulation (24 assets, one market factor plus 4 sectors, 252 days, 200 draws, sector order as the tree), true volatility relative to HRP was:

| Variant | g = 0.25 | 0.5 | 0.75 | 1 |
|---|---|---|---|---|
| h = 0 edge | 1.034 | 1.052 | 1.063 | 1.072 |
| g = h, negatives clipped, renormalised | 0.956 | 0.903 | 0.874 | 0.863 |

  In the same test long-only minimum variance scored 0.835 and equal weight 1.093. So: use g = h = gamma, set negatives to 0, then `capAndNormalize`. This is one synthetic design, not evidence about markets.
- [paper] With a gross-leverage cap of 1, applied by blending toward equal weight, the volatility gain over HRP **disappears in 4 of 7 universes** and is 4.7% to 6.1% in the other three. That blending rule is not our clipping rule, but it is the closest published evidence for a long-only account.

### Edge cases

- Always check `sum(w) > 0` and gross leverage `sum|w| / sum(w)`. If the sum is not positive or leverage exceeds about 5, fall back to gamma = 0. [ours]
- A grid can step over a zero: one example has positive budgets at all 11 grid points and two roots between them. [paper]
- The matrix must be positive definite. Our `covariance(shrink = 0.3)` normally ensures that. With 126 observations, limit the number of assets. [ours]
- Solve linear systems with Cholesky and symmetrise C and E after each step. [ours]
- Suggested pool: gamma in {0, 0.5, 0.8}. Each extra value adds a trial to PBO and deflated Sharpe. [ours]

### Reported limitations [paper]

- The best gamma is a retrospective choice. In 5 of 7 universes it is 1.0, plain minimum variance.
- The single significant interior gain (US megacaps, gamma 0.8, 2.4% below min variance, adjusted p = 0.021) fails correction across universes (p = 0.147), and is only about 0.1% below long-only min variance.
- Lower volatility is not better return: on sector and factor ETFs Sharpe fell from 0.81 to 0.37.
- Current-ticker survivorship. Financing, borrowing and drift trading are excluded.

---

## 4. `ml_ensemble`: Diversified Expert Ensemble (DEE), arXiv 2611.12389

### Method [paper]

1. N predictors of six types: OLS, ridge, lasso, elastic net, shallow MLP, soft decision tree.
2. Each trains on its own bootstrap sample (`floor(beta*T)` observations, with replacement) and its own random feature subset (`floor(gamma*F)`). Every feature must be used by at least one predictor.
3. Drop predictors whose validation RankIC is below `mean(IC) - kappa*std(IC)`.
4. The score is the **equal-weight mean** of the survivors.
5. Early stopping watches the ensemble's validation loss, not each member's.

### Defaults [paper]

| Parameter | Value |
|---|---|
| N | 50 = 10 OLS + 2 ridge + 5 lasso + 3 elastic net + 15 MLP + 15 soft tree |
| beta, gamma, kappa | 0.8789, 0.5, 1.5 |
| Penalty | 1e-3 |
| MLP | one shallow net, hidden width 32, batch norm |
| Soft tree | depth 12 |
| Training | Adam, lr 1e-3, weight decay 1e-4 (off for penalised members), batch 8192, up to 8000 steps, patience 50, check every 20 steps |

The text describes round-robin type assignment, but the reported mix is uneven. Use the explicit counts. Gains flatten near N = 20: RankIC rises 0.0075 from N = 2 to 10, and only 0.0005 from 20 to 50.

### Adaptation [ours]

- The paper has 158 daily features. We have 6 price features and monthly rebalancing, so expect far less decorrelation from feature subsets. At F = 6 and gamma = 0.5 each member sees 3 features.
- N = 20 is enough. Practical types without a deep-learning library: closed-form ridge at 2 or 3 penalties, lasso or elastic net by coordinate descent, bagged shallow regression trees, a small MLP. Skip depth-12 soft trees (4096 leaves).
- Bootstrap **whole dates**, not single rows, because stocks on one date share the market shock.
- Purge: training labels must end before validation starts, so leave a gap of `horizon` sessions. The last label must be known at the rebalance date, as `ridgeModel` already ensures.
- Z-score each member's predictions across assets before averaging. MSE-trained members differ in scale, and lasso can return a constant.
- Standard deviation of zero (constant prediction): RankIC is undefined, so drop the member. If fewer than 3 survive, use all non-constant members. If none is left, return zero weights so that the overlay goes defensive.
- Portfolio step: same as `ml_ridge` (top K, positive score, inverse-vol, caps).
- Cache fitted models per rebalance date across pool variants, otherwise the daily sweep slows sharply.

### Reported limitations [paper]

- Small gain: RankIC 0.060 against 0.059 for XGBoost and 0.053 for an MLP. Sharpe 1.846 against 1.757 for XGBoost.
- **Sharpe is from a daily-rebalanced top-50 backtest, and the paper states that realistic frictions were not studied.** Do not carry 1.846 into expectations.
- One market (CSI 300), one test period (2017 to 2020). Regime shifts are not examined.

---

## Shared test list [ours]

1. Weights are in [0, cap], sum to at most 1, and contain no NaN.
2. Same seed and window give identical weights.
3. Changing prices after the rebalance date changes nothing.
4. On a convex objective, `pso` and `cem` land within 1% of the existing projected-gradient solution. If they do not, they are not converged.
5. Every new variant is counted in the PBO and deflated-Sharpe trial total.
