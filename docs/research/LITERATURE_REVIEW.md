# Literature review: choosing and managing portfolios with optimisation, ML and LLMs

December 2026. Companion file: `algorithm_notes.md` (equations and defaults for the four methods being added).

This is a research document, not investment advice. Most sources are arXiv preprints that have not been peer reviewed.

## 1. Executive summary

**The new methods deserve a place in the test pool. None deserves to be trusted in advance.** The most careful recent papers mostly report small, fragile or absent gains over simple portfolios, and several report failures plainly.

1. **The optimiser is rarely the bottleneck.** With the same number of function evaluations, plain particle swarm (PSO) wins 21 of 40 configurations (52.5%), and the adaptive hybrid we are adding wins 8 (20%) [2608.11258]. That paper tests mathematical functions, not portfolios.
2. **Long-only minimum variance is hard to beat on risk.** The Schur allocator we are adding improves on hierarchical risk parity (HRP), but in 5 of 7 universes its best setting is simply minimum variance [2612.25190].
3. **Averaging different ML models helps a little.** The adopted ensemble reaches a rank correlation with future returns of 0.060, against 0.059 for a single XGBoost model [2611.12389].
4. **Trading costs erase most ML signals.** A daily ridge strategy falls from a Sharpe ratio of 3.88 before costs to 0.60 at 20 basis points. On the 1,000 largest US stocks it is negative even at 0.8 basis points [2606.09420].
5. **LLM agents mostly earn market exposure.** Six models over 91 runs show no significant alpha; the mean is −2.3% a year [2611.19530]. In a separate benchmark, nine of ten agents have negative stock-selection alpha [2605.28359].
6. **Passing a robustness statistic is not proof.** One search had a probability of backtest overfitting (PBO) of only 0.01, yet its Sharpe ratio fell from 1.69 to 0.18 out of sample [2608.27734].
7. **Options are a cost-and-risk tool here, not a return source.** In a 2025 test of eight LLMs, every median episode lost money, while a mechanical protective put cut drawdown about twice as much at similar active return [2609.33470].

**What this means for the app:** keep equal weight, SPY and long-only minimum variance as permanent yardsticks, count every trial, rebalance monthly or slower, let LLMs explain and check rather than pick, and rely on forward paper tracking more than on any backtest.

## 2. Method and limits

**Search.** We used alphaXiv full-text and semantic search, covering arXiv papers from January 2025 to December 2026. Topics were metaheuristics, return prediction, LLM agents and alpha mining, allocation, bonds, options and evaluation. A candidate list supplied at the start of the project was the seed.

**Selection.** We preferred papers with out-of-sample tests, stated costs, or direct relevance to a method in the app. We deliberately looked for audits and negative results.

**Reading.** We opened 36 papers through a tool that returns the pages most relevant to our questions. This is not the same as reading every page and appendix. If we say a paper does not report something, we mean it was not in the pages we read. Every number below comes from those pages. Papers seen only as search results are marked *(abstract only)* and support no numbers.

**Limits.**
- This is a selective review, not a systematic one: one person's search, no double screening, no meta-analysis.
- Journal-only work is under-represented.
- Sharpe ratios from different papers are **not comparable**. Markets, dates, costs, leverage and rebalancing all differ.
- Many equity tests use Chinese A-shares, where signals look stronger than in the US (section 4).
- Twelve papers on the seed list were not read and are not cited: 2603.28255, 2605.28853, 2606.25761, 2608.07536, 2609.33767, 2610.06947, 2610.09699, 2610.10407, 2611.21897, 2611.38503, 2612.04137 and 2612.12578. Stand-alone option portfolios are therefore a gap.
- We found no paper that tests a universe like ours, with US and Israeli stocks plus ETFs for a small retail account.

**Evidence grades** (ours, used in section 10). **A**: long real-data test with costs or formal inference. **B**: real out-of-sample data with important gaps. **C**: simulation, in-sample or non-finance evidence only.

## 3. Metaheuristics

Metaheuristics search by trial and improvement. They make sense when the problem is not convex, for example with a limit on the number of holdings. Plain long-only mean-variance is convex, and an exact solver is faster and better.

**Particle swarm.** AHPSO [2608.11258] blends swarm moves with gradient steps, and gives the gradient more influence as the swarm converges. With equal *iterations*, one variant ranks first of nine methods. But it uses about 61 times the function evaluations at 30 dimensions. With equal *evaluations*:

| Result over 40 configurations | Plain PSO | AHPSO |
|---|---|---|
| Wins | 21 (52.5%) | 8 (20%) |
| Average rank (lower is better) | 2.60 | 3.88 |

The other 11 were ties. Against CMA-ES, a standard adaptive search method, the result is 20 wins and 20 losses, and CMA-ES has the best mean on both engineering problems.

**Cross-entropy method (CEM).** CEM samples candidates, keeps the best few, and re-samples around them. TierCEM [2610.01319] ranks candidates by ordered constraints instead of one weighted penalty. It comes from **robotics**. In one task it cut lane violations to 3.2%, against 27.8% for a tuned weighted version, but its position error was 45.32 pixels against 13.70. In a separate robot-navigation test, ranking the task last meant 0 of 10 runs reached the goal: the robot simply stalled. The lesson carries over directly: if risk limits come first and are tight, return may never be optimised.

**CMA-ES.** The comparison above makes it the natural next baseline. We found no opened paper showing an out-of-sample portfolio benefit. RCMAES [2604.27138] is a recent benchmark variant *(abstract only)*.

**Evolutionary multi-objective search.** An enhanced NSGA-II with a holdings limit beat the standard version on two frontier-quality measures in 10 of 10 runs across four markets of 85 to 418 stocks [2607.09566]. A reinforcement-learning-guided version improved convergence by 5.8% and 4.4% on two test functions, then was applied to 30 NASDAQ-100 stocks chosen in December 2025 with prices from June 2022 [2607.16194]. Both evaluate **in-sample frontiers only**. The second also picks its stocks with hindsight.

**LLM-written optimisers.** An agent wrote ten metaheuristics for the holdings-limit problem. Hill climbing came closest to the published best, with mean error of 1.4351 against 1.3464 on the S&P set. PSO contributed nothing to the pooled frontier on the 225-stock Nikkei set [2601.00770]. This again measures frontier error, not investment results.

**Quantum and quantum-inspired.**
- A hybrid quantum genetic algorithm was tested on groups of nine assets, only 512 possible portfolios, over one year with no out-of-sample test [2604.11667].
- A photonic machine reached a peak Sharpe of 0.760 against 0.715 for the Gurobi solver, but in another sweep Gurobi led 0.718 to 0.715. The peak was the best of 48 configurations chosen on the test period. Its abstract and methods also describe the test length differently [2608.14134].

**Verdict.** Use PSO and CEM only where the holdings limit or ordered limits make the problem non-convex. Always run plain PSO as a control.

## 4. Machine learning and deep learning for stock selection

**Transformers and deep sequence models.** The most useful test we found compares 15 architectures on US stocks over 1,197 test days from March 2020 [2606.09420]:

| Daily long-short model | Sharpe before costs | Sharpe at 20 bps |
|---|---|---|
| Ridge | 3.88 | 0.60 |
| LSTM | 0.98 | 0.60 |
| Transformer encoder | 0.71 | 0.48 |
| Ordinary least squares | 2.48 | −2.32 |

- In the constrained portfolio at 20 bps, every promoted model was negative, while the market factor had a Sharpe of 1.14.
- Moving ridge from daily to weekly rebalancing raised its net Sharpe from 0.60 to 1.02.
- Among the 1,000 largest stocks, the best model reached only 0.08 even at 0.8 bps.

This supports simple models and slow trading. It also warns that a large-cap universe like ours is where such signals are weakest.

PRISM-VQ, a transformer-style factor model, shows the same market gap: rank correlation of 0.0646 in China's CSI300 but 0.0141 in the S&P 500. Removing its known-factor inputs cut the US figure by 78% [2605.13407].

**Ensembles.** The adopted paper [2611.12389] averages many varied models:

| CSI300, 2017 to 2020 | Rank correlation | Sharpe |
|---|---|---|
| Ensemble | 0.060 | 1.846 |
| XGBoost | 0.059 | 1.757 |

It rebalances daily and does not study trading frictions. Gains flatten at about 20 members. FToken [2611.30112] gives independent support for *diversity*: equal averaging across different model designs beat DoubleEnsemble (0.0421 against 0.0392) and gave better portfolio results than a learned gate (information ratio 1.34 against 1.12). Its fixed stock lists have survivorship bias.

**Decision-focused learning.** These methods train the model on portfolio quality, not forecast accuracy. On the 500 largest NYSE stocks over 2010 to 2024, a hybrid covariance reached a Sharpe of 0.8491 against 0.7062 for equal weight [2611.35766]. Three cautions apply: the blend weight was the best one on test data; the gain over the simpler factor-based version was not significant; and turnover was about 12% a day. Equal weight still had the higher return (12.85% against 10.83%), with a much deeper drawdown (40.77% against 23.50%).

**Reinforcement learning.** A J.P. Morgan study reports a Sharpe of 1.17 against 0.68 for mean-variance across 11 S&P sectors [2602.17098]. It assumes **no transaction costs**, and its results table compares only with a mean-variance portfolio based on a 60-day window, not with equal weight or the index. It was posted in 2026 but is a 2023 workshop paper. In a factor study, a reinforcement-learning agent's Sharpe collapsed to 0.088 in one setting and ranged from 0.168 to 0.718 across random seeds [2608.14134]. We reject it for now.

## 5. LLM-based methods

**Trading agents.** Three benchmarks with leakage controls agree on the main point.

- **rta-bench-1** [2611.19530]: 91 runs, six models, three US markets. No significant alpha. Market exposure explains a median 78% of returns. Stock choices rank at the 54th percentile, where a random same-sector stock ranks 50th. Two seeds of the *same* model differ by 5.2 points on average; the best and worst *models* differ by 8.7.
- **KTD-FIN** [2605.28359]: ten models on CSI300 with names and dates hidden. Five beat the index, but nine have negative selection alpha. Of 18 trained ML baselines, 11 are also negative.
- **OpenPM** [2608.09988]: S&P 500, one window of two months. With weak analyst input, no LLM beat equal weighting of the same candidates; with strong input, four of five did. One stock, Intel, explained most of the profit in the case study. The authors call the returns upper bounds, not validated alpha.

**Committees.** OpenPM is the closest match to our Claude and Gemini committee. It found that *evidence quality* mattered more than which LLM built the portfolio, and that turnover was the main cost. It also kept a deterministic checker on the critical path. We did not find an opened study showing that debate between LLMs improves investment results.

**News and sentiment.** In rta-bench-1, an LLM news score had a correlation of 0.004 with the next five days' returns. A headline rule that seemed to earn 32.0 bps per trade lost 6.7 bps once trades used publication time and the next open. By contrast, a survey by authors of the underlying methods reports long-short news portfolios with Sharpe ratios of about 4.8 to 4.9, before costs and on a daily horizon [2612.05165]. These differ in horizon, breadth and design. For a monthly, long-only investor, the first is the more relevant warning.

**Look-ahead bias.** An LLM may remember what happened next. The survey [2612.05165] finds the bias modest for daily single-stock news, but larger for **large firms, recent periods, long horizons and market-wide forecasts**. Three of those describe our use. In one example, the same 2018 article produced a three-month forecast of 0.44% from a model trained only on earlier data, and 18.83% from one trained through 2024. A backtest of the LLM committee over dates before its training cutoff should therefore not be trusted. A wider survey exists [2612.13003] *(abstract only)*.

**Alpha mining.** Many systems now ask LLMs to write factor formulas, including CosmosAlpha [2611.04555] and AlphaSchema [2607.26642] *(both abstract only)*. The evaluations we opened are sobering:

- **AutoAlphaBench** [2611.37610]: mean Sharpe was lower on held-out data in **all 26** campaigns with both figures. One model working without guidance fell from 2.22 to −0.06. Giving it a research direction helped: 2.73 to 1.51.
- **An audit of one mining project** [2610.29500]: its published catalogue of 1,837 formulas had silently dropped every formula that failed out of sample. The checkpoint held 368 with negative results. Simple untrained signals also showed positive associations.

**State of the field.** A pre-registered audit of 91 LLM trading papers [2611.18934] looked at the 75 with trading tests. 51% deducted no costs, the median test lasted 12 months, and only five (7%) combined costs, leakage control and a trial count. The author sells research tooling and used LLM coders, so treat it as informative, not final.

## 6. Risk-based allocation

**HRP and Schur.** HRP groups similar assets and splits risk between groups. The Schur method [2612.25190] adds back some of the correlation information HRP ignores. Its reported results:

- The best setting, *chosen in hindsight*, cut volatility against HRP by 7.4% to 40.0% across seven universes.
- In 5 of 7, that best setting was plain minimum variance.
- Only US mega-caps showed a gain from an in-between setting: 2.4%, with p = 0.021 before and **0.147 after** correcting for multiple tests. That was still about 0.1% worse than long-only minimum variance.
- Banning leverage removed the gain in 4 of 7 universes.
- Lower risk was not always better: in one universe Sharpe fell from 0.81 to 0.37, although it rose in some others.

A separate study agrees that HRP is not a free lunch [2607.18624]. On 49 US industry portfolios with the market effect removed, HRP had slightly lower volatility than long-only minimum variance (0.001593 against 0.001614) but about four times the turnover (0.1504 against 0.0382). The authors' own block-shrinkage method cut volatility by 9.1% and turnover by 37% against minimum variance. That is promising, but it was tested on long-short momentum returns, not a long-only stock portfolio.

**When simple rules are optimal.** A theory paper shows HRP equals minimum variance only in special cases, such as uncorrelated assets. It also shows why estimated minimum variance gets worse as the number of assets approaches the number of observations [2606.12612]. It reports no experiments of its own.

**CVaR and EVaR.** CVaR is the average loss in the worst cases; EVaR is a stricter relative. The best evidence is a 26-year test on US sector ETFs, long-only with monthly rebalancing, which is close to our setup [2608.18022]:

| Portfolio | Sharpe, no costs | Sharpe at 25 bps |
|---|---|---|
| Equal weight | 0.537 | 0.535 |
| Minimum variance | 0.559 | 0.545 |
| Maximum Sharpe | 0.476 | 0.427 |
| Minimum CVaR (matched model) | 0.550 | 0.530 |
| Minimum EVaR (best variant) | 0.616 | 0.573 |

The best EVaR result is not significantly better than minimum variance (p = 0.320) or equal weight (p = 0.438), and it is the best of many variants. With normal distributions, EVaR was almost identical to minimum variance. Note also that **maximising Sharpe came last in this table**.

**Regime switching.** Adding a hidden Markov model to a clustered allocator in Indonesia cut the cumulative return from 29.97% to 1.60%, and raised monthly turnover from 5.41% to 24.58%. Equal weight had a higher Sharpe than either [2610.27751]. The universe has only five assets, so this is a caution, not a general law.

**Shrinkage.** Pulling a noisy covariance matrix towards a simple one remains the cheapest upgrade. Ledoit-Wolf shrinkage beat the whole Schur family in two of seven universes, by 5.8% and 1.5% [2612.25190].

## 7. Bonds

**Corporate bond factors: a replication crisis.** Across 108 signals from 2002 to 2024, only 26 of 432 test specifications (6.0%) kept a significant alpha after correcting for multiple tests [2604.07880]. Short-term reversal shrank from −0.99% to −0.09% a month once price errors were handled. A 0.30% momentum premium came entirely from removing outliers after the fact. Trading costs were still not deducted. We should not build corporate bond factor strategies. A December 2026 paper covers ML bond valuation [2612.21541] *(abstract only)*.

**Yield curves and duration.** A study of 43 forecasting models for duration management reports a US information ratio of 0.46, but the chosen model made the better duration call in only 52.6% of periods. The finalists were filtered on test-period results, and we saw no trading costs in the pages read [2606.26815].

**Multi-period bond allocation.** Dynamic programming beat a static mean-variance bond portfolio by 0.7 to 4.0 percentage points over six months, depending on costs [2609.38765]. This is a **simulation in which the model knows the true yield process**, and the authors call it an upper bound. It raised return, not safety: the worst-5% outcome was often lower.

**Convertibles.** For next-day prices of 100 Chinese convertibles, a neural network did not beat "tomorrow equals today": error of 2.3619 against 2.3577. Direction was right 50.53% of the time, against 52.07% for always guessing the common direction [2610.33453]. Reject.

**Verdict.** Hold bonds through liquid ETFs. Treat duration as a risk choice shown to the user, not a forecast.

## 8. Options, hedging and complex instruments

**Protective puts and trend following.** The source for our calculator [2607.00883] compares ways to limit tail loss (lower CVaR is better):

| Approach | 95% CVaR, one year |
|---|---|
| Equity only | 0.7126 |
| With puts | 0.6265 |
| With trend following | 0.4734 |
| Half and half | 0.2773 |

It is **simulation only**: 2,000 paths and theoretical option prices, with no bid-ask spread, no volatility skew and no historical test. The authors say live use needs cost tests. The idea that puts help in sudden crashes and trend in slow declines is useful. The size of the benefit is not established. The paper does not itself supply a cost calculator; ours is an application of its pricing setup.

**Deep hedging.** Neural networks can learn to hedge option positions.
- On S&P 500 calls over 2015 to 2023, one agent cut downside variance significantly in 7 of 9 years but failed significantly in 2022, with trading costs set to zero [2605.21696].
- Another, using a second option as a hedge, had a profit-and-loss deviation of 0.484 against 0.560 for the standard method over 2019 to 2022, at similar cost. Its test has only 15 independent windows, and it did worse than the standard method in calm 2021 [2611.32790].

Both solve a dealer's problem: hedging an option already sold. We do not sell options.

**LLM option agents.** LiveOption [2609.33470] tested eight models in 2025. Every median episode return was negative in both tasks. Risk checks rejected 7.0% to 66.1% of same-day-expiry orders. A mechanical 0.30-delta protective put bought about twice the drawdown reduction at roughly the same active return.

**A practical limit.** A standard US equity option covers 100 shares. A $27,000 portfolio is over-hedged by one contract on any ETF priced above $270. The calculator should show this mismatch before showing any benefit. It should also include the bid-ask spread: in one S&P 500 option sample the half-spread averaged 1.05%, rising to 1.94% in 2020 [2611.32790].

## 9. Evaluation: how we could fool ourselves

**Overfitting and trial counting.** The deflated Sharpe ratio (DSR) lowers confidence as more strategies are tried. It works only if every trial is counted. In [2608.27734]:
- A strategy with leaked future data scored a perfect DSR of 1.00. **Deflation does not detect leakage.**
- An LLM search with 102 trials had a PBO of 0.01, then fell from 1.69 to 0.18 out of sample. Buy-and-hold made 0.60.
- Five of five repeated runs were profitable out of sample. None passed the DSR test.
- A true Sharpe of 0.6 needs about 11 years of out-of-sample data to reach a t-statistic of 2.

**Sharpe inference after ML.** Standard errors that ignore model estimation are too small [2611.29747]. For S&P 500 timing models, the usual test rejects zero Sharpe in 9 of 9 cases; the corrected test in 6 of 9. None of the timing strategies significantly beat passive benchmarks. The correction does not overturn everything: 7 of 9 long-short strategies stayed significant.

**Execution realism.** Changing fill assumptions can reorder strategies. Between near-ideal and stressed execution, rank agreement was 0.21 in volatile synthetic markets and 0.82 in calm ones [2610.05077]. The author recommends re-running *all* strategies under other cost settings, not subtracting costs afterwards.

**Rules we draw from this**
1. Count archived, deleted and LLM-proposed strategies as trials. If optimisation runs daily and weak portfolios are archived, the visible list is a list of survivors.
2. Report results at 0, 10 and 25 bps, re-running the whole pool each time. Costs for Israeli stocks need their own estimate.
3. Show equal weight, SPY and long-only minimum variance beside every proposal.
4. Show an uncertainty range on Sharpe, not one number.
5. Treat today's stock list as survivorship-biased, including for the yardsticks built from it.
6. Start the real evidence clock on the day a portfolio is frozen for forward tracking.

## 10. Comparison table

| Method | Data needed | Compute | Evidence | What the paper reports | Fit for this app |
|---|---|---|---|---|---|
| Adaptive hybrid PSO [2608.11258] | Prices | Medium | C, not finance | Loses to plain PSO at equal budget, 20% to 52.5% | **Adopt as a candidate**, with plain PSO as control |
| Tiered CEM [2610.01319] | Prices | Medium | C, robotics | Respects priorities; can miss the goal | **Adopt as a candidate**: ordered risk limits fit us |
| Schur HRP [2612.25190] | Prices | Low | B | 5 of 7 optima are minimum variance | **Adopt as a candidate**, fixed setting |
| Diverse ML ensemble [2611.12389] | Prices, more features | Medium | B, China | 0.060 against 0.059 rank correlation | **Adopt as a candidate**, monthly only |
| Puts plus trend [2607.00883] | Option quotes | Low | C, simulation | CVaR 0.7126 to 0.2773 | **Adopt the calculator**; no automatic hedging |
| Block-structured shrinkage [2607.18624] | Prices | Low | B | 9.1% less volatility, 37% less turnover | **Later**: strongest next allocator |
| Minimum EVaR [2608.18022] | Prices | High | A | 0.616 against 0.559; not significant | **Later**, simple CVaR first |
| Decision-focused covariance [2611.35766] | Prices, factors | High | B | 0.8491 against 0.7062 for equal weight | **Later**: turnover too high |
| CMA-ES [2608.11258] | Prices | Medium | C | Ties AHPSO 20 to 20 | **Later**, as a benchmark |
| NSGA-II variants [2607.09566, 2607.16194] | Prices | Medium | C, in-sample | Better frontiers, no future test | **Later**, only if a frontier view is wanted |
| Deep sequence models [2606.09420] | Large panel | High | A | Negative at 20 bps once constrained | **Reject** |
| Reinforcement learning allocation [2602.17098] | Prices | High | B, no costs | 1.17 against 0.68 | **Reject** for now |
| LLM stock-picking agents [2611.19530, 2605.28359] | News, prices | API cost | A/B | No significant alpha; 9 of 10 negative | **Reject** as a return source |
| LLM alpha mining [2611.37610] | Large panel | API cost | B | Weaker out of sample in 26 of 26 | **Reject** unguided; guided ideas later |
| Regime-switching allocation [2610.27751] | Prices | Low | B, five assets | 29.97% falls to 1.60% | **Reject** |
| Quantum optimisers [2604.11667, 2608.14134] | Special hardware | Special | C/B | Tiny problem, or best of 48 settings | **Reject** |
| Corporate bond factors [2604.07880] | Bond trades | Medium | A | 6.0% of alphas survive | **Reject** |
| ML duration timing [2606.26815] | Yield curves | Medium | B | 52.6% correct calls | **Reject** as a signal |
| Convertible price forecasting [2610.33453] | Bond panel | Medium | B | No gain over a random walk | **Reject** |
| Deep hedging [2605.21696, 2611.32790] | Option data | High | B | Mixed by year | **Reject**: not our problem |
| LLM option trading [2609.33470] | Live option chains | API cost | B | All median returns negative | **Reject** |

## 11. What we adopt and how it maps to the code

"Adopt" means *add to the pool and let walk-forward testing decide*. This section describes the code as it stood while this review was written; it was still being developed.

| Family | What we take | What we change | What to check |
|---|---|---|---|
| `pso` | Swarm plus gradient, gated by diversity | Objective is return minus CVaR; limit on holdings; projection onto weight caps | Add a run with `gradient: false` at equal evaluations. If it is no worse, drop the hybrid |
| `cem` | Ordered tiers | CVaR, then drawdown, then return; limits relative to equal weight | Report how often the limits are met. If rarely, return is never optimised |
| `schur_hrp` | Schur recursion | One setting (γ = 0.5); negatives clipped; falls back to HRP | Compare with `min_variance`. Do not tune γ on test data |
| `ml_ensemble` | Varied models, equal votes, weak ones dropped | 16 small members on six price features; monthly horizon | Compare with `ml_ridge` after costs |
| Protective-put calculator (planned; not in the code we read) | Theoretical put price, rolled monthly | Show it as a cost, with contract size | Use real ask prices. Never present the simulated benefit as expected |

**Four design points that the literature raises**

1. **The tail estimate is thin.** PSO and CEM use 378 trading days as weekly returns, about 75 observations. The worst tenth is about **8 weeks**, used to weigh up to 30 assets. Expect noisy solutions. A longer window or daily tail estimates would help.
2. **Pre-screening is itself a strategy.** Large universes are first cut to names with strong recent risk-adjusted returns and low volatility. That adds momentum and low-volatility tilts before the optimiser starts. Test equal weight on the *same screened list*; otherwise the screen's effect will be credited to the algorithm. The screen now also applies to `min_variance` and `max_utility`, so their older results are not directly comparable.
3. **The default pool grew by nine strategies.** The trial count used by the deflated Sharpe ratio must grow with it.
4. **Expect overlap.** `schur_hrp` should resemble `min_variance`, and `ml_ensemble` should resemble `ml_ridge`. Near-identical proposals should be shown as one idea, not as agreement between methods.

**A check of our own.** In a small synthetic simulation (24 assets, 252 days, 200 draws), the clipped Schur version at the midpoint had 0.903 times the volatility of HRP; long-only minimum variance had 0.835. This is a toy example, not market evidence, but it points the same way as the paper.

**Role of the LLM committee.** The evidence supports explaining, summarising filings, checking for conflicts and applying written rules. It does not support free choice of stocks or timing. Sentiment should stay a small, capped tilt with its own on/off comparison. Hard limits belong in ordinary code, not in a prompt.

## 12. Roadmap

**Now**
1. Add the four families, plus the plain-PSO and screened-equal-weight controls.
2. Report results at three cost levels.
3. Keep every trial, including archived portfolios, in the count.
4. Freeze each proposed portfolio with its date and track it forward.

**Next, if forward tracking works well**
1. Block-structured or Ledoit-Wolf shrinkage for all covariance-based families.
2. Uncertainty ranges for Sharpe that allow for model selection.
3. A turnover penalty inside the optimisers.
4. An on/off test of the sentiment tilt using publication times and next-open prices.

**Later**
1. Fundamentals as extra ML features, using filing dates.
2. Minimum CVaR or EVaR on ETFs.
3. CMA-ES as an optimiser benchmark.
4. LLM-suggested hypotheses within a set research direction, each counted as a trial.

**Not planned:** LLM option trading, corporate bond factors, convertible forecasting, reinforcement-learning allocation, quantum optimisers.

**When to remove a family.** Decide this in advance. We suggest retiring a method if, after costs, it does not beat its simple control (named in section 11) across walk-forward windows. Short forward tracking cannot settle the question: as section 9 notes, a good strategy may need a decade to prove itself statistically. Forward results are best used to catch errors and broken assumptions early.

## 13. References

Dates are the month of first posting on arXiv. All are preprints unless a venue is given.

### Opened (36)

- [2601.00770](https://arxiv.org/abs/2601.00770). Paquette-Greenbaum, S. and Yu, J. *LLM Agents for Combinatorial Efficient Frontiers: Investment Portfolio Optimization*. Jan 2026.
- [2602.17098](https://arxiv.org/abs/2602.17098). Sood, S. et al. *Deep Reinforcement Learning for Optimal Portfolio Allocation: A Comparative Study with Mean-Variance Optimization (FinPlan workshop, ICAPS 2023)*. Feb 2026.
- [2604.07880](https://arxiv.org/abs/2604.07880). Dickerson, A., Robotti, C. and Rossetti, G. *The Corporate Bond Factor Replication Crisis*. Apr 2026.
- [2604.11667](https://arxiv.org/abs/2604.11667). Rossi Junior, R. et al. *A Comparative Study of Hybrid Quantum and Classical Genetic Algorithms in Portfolio Optimization*. Apr 2026.
- [2605.13407](https://arxiv.org/abs/2605.13407). Kim, N. and Song, J. W. *Vector-Quantized Discrete Latent Factors Meet Financial Priors (PRISM-VQ)*. May 2026.
- [2605.21696](https://arxiv.org/abs/2605.21696). Zernikov, K. *What Does Deep Hedging Actually Learn? Delta Corrections, Regime Fragility, and Symbolic Distillation*. May 2026.
- [2605.28359](https://arxiv.org/abs/2605.28359). Zhu, T. et al. *KTD-FIN: A Memory-Controlled Benchmark for LLM Trading Agents on Stock Markets*. May 2026.
- [2606.09420](https://arxiv.org/abs/2606.09420). Zhang, A., Cheng, Y. and Leung, K. *Benchmarking Deep Time Series Models for Equity Portfolios*. Jun 2026.
- [2606.12612](https://arxiv.org/abs/2606.12612). Noguer i Alonso, M. *The Mathematics of Heuristic Portfolio Optimization (HPO)*. Jun 2026.
- [2606.26815](https://arxiv.org/abs/2606.26815). Lausser, T., Vuolo, J. E. and Zagst, R. *Data-Driven Duration Management: Term Structure Forecasting Using Machine Learning*. Jun 2026.
- [2607.00883](https://arxiv.org/abs/2607.00883). Noguer i Alonso, M. and Al-Fallouji, A. *Tail Risk Management with Puts and Trend Following: A CVaR Framework for Crashes and Drawdowns*. Jul 2026.
- [2607.09566](https://arxiv.org/abs/2607.09566). Ramezani, D. and Abouei Ardakan, M. *Large-Scale Portfolio Optimization Problem Under Cardinality Constraint With Enhanced Multi-Objective Evolutionary Algorithms*. Jul 2026.
- [2607.16194](https://arxiv.org/abs/2607.16194). Wang, Z. et al. *Reinforcement Learning-Guided NSGA-II Enhanced with Gray Relational Coefficient (published in Mathematics, doi 10.3390/math14020296)*. Jul 2026.
- [2607.18624](https://arxiv.org/abs/2607.18624). Ovalle, D., Laird, C. D., Grossmann, I. E. and Peña, J. *Fragility of Minimum-Variance Portfolios*. Jul 2026.
- [2608.09988](https://arxiv.org/abs/2608.09988). Cai, X. et al. *OpenPM: Auditable Point-in-Time Evaluation for LLM Portfolio-Management Agents*. Aug 2026.
- [2608.11258](https://arxiv.org/abs/2608.11258). Gurudeo, A. *Adaptive Hybrid Particle Swarm Optimization with Gradient Descent*. Aug 2026.
- [2608.14134](https://arxiv.org/abs/2608.14134). Sahoo, N., Tee, C. W. and Griffin, P. *Photonic Quantum Computing vs. Classical Solvers in Constrained Factor Portfolio Optimization*. Aug 2026.
- [2608.18022](https://arxiv.org/abs/2608.18022). Choi, J. *Entropic Value-at-Risk portfolio optimization for tempered stable Lévy processes*. Aug 2026.
- [2608.27734](https://arxiv.org/abs/2608.27734). Gençay, E. *What survives honest evaluation? Leakage-safe, search-aware assessment of LLM-driven trading strategy discovery*. Aug 2026.
- [2609.33470](https://arxiv.org/abs/2609.33470). Luo, H. et al. *LiveOption: Evaluating LLM Agents in Structured Option Trading with Nonlinear Payoffs*. Sep 2026.
- [2609.38765](https://arxiv.org/abs/2609.38765). Ramachandran, B., Iyer, S. and Jain, S. *Multiperiod bond portfolio optimization with transaction costs using a Markov Decision process*. Sep 2026.
- [2610.01319](https://arxiv.org/abs/2610.01319). Roldan Sanchez, F. et al. *Cross-entropy optimization with prioritized constraints*. Oct 2026.
- [2610.05077](https://arxiv.org/abs/2610.05077). Xue, W. *How Execution Assumptions Change Short-Horizon Sharpe Rankings: Evidence from a Synthetic Trading Benchmark*. Oct 2026.
- [2610.27751](https://arxiv.org/abs/2610.27751). Supriadi and Siswoyo, B. *Market Regime-Based Multi-Asset Portfolio Optimization Using Nested Clustered Optimization*. Oct 2026.
- [2610.29500](https://arxiv.org/abs/2610.29500). He, Y. *Auditing LLM Alpha-Factor Mining: Metric Provenance and Full-Cohort Reanalysis*. Oct 2026.
- [2610.33453](https://arxiv.org/abs/2610.33453). Zhong, D. et al. *Cross-Bond Panel Learning for Next-Day Price Forecasting of Chinese Convertible Bonds: A Reality Check*. Oct 2026.
- [2611.12389](https://arxiv.org/abs/2611.12389). Li, D. *Diversification Across Predictors: Heterogeneous Ensemble Learning for Cross-Sectional Return Prediction*. Nov 2026.
- [2611.18934](https://arxiv.org/abs/2611.18934). Zhang, H. *Short Windows, Unmodelled Costs, Unknown Cutoffs: A Pre-Registered Evidence Audit of 91 LLM Trading Papers*. Nov 2026.
- [2611.19530](https://arxiv.org/abs/2611.19530). Wang, J. *LLM Trading Agents Earn Beta, Not Alpha: A Look-Ahead-Free Benchmark*. Nov 2026.
- [2611.29747](https://arxiv.org/abs/2611.29747). Barendse, S. and Cheng, M. *Sharpe Ratio Inference after Machine Learning*. Nov 2026.
- [2611.30112](https://arxiv.org/abs/2611.30112). Wang, J. et al. *FToken: Factors as Tokens for Dual-Axis Cross-Sectional Return Prediction*. Nov 2026.
- [2611.32790](https://arxiv.org/abs/2611.32790). Colombi, M., Di Francesco, M. and Rossi, P. *Delta-Vega Hedging with Deep Reinforcement Learning: From Simulation to Reality*. Nov 2026.
- [2611.35766](https://arxiv.org/abs/2611.35766). Wang, Y. and Wang, R. *Decision-Focused Covariance Hybrid for Portfolio Optimization*. Nov 2026.
- [2611.37610](https://arxiv.org/abs/2611.37610). Deng, K. et al. *AutoAlphaBench: Can an Agent Find Alpha that Survives the Future?*. Nov 2026.
- [2612.05165](https://arxiv.org/abs/2612.05165). Engelberg, J. et al. *Lookahead Bias in Large Language Models: Measurement and Mitigation*. Dec 2026.
- [2612.25190](https://arxiv.org/abs/2612.25190). Knežević, P. and Posedel Šimović, P. *Decoupled Schur Allocation: A Two-Channel Bridge between Risk Parity and Minimum Variance*. Dec 2026.

### Abstract only (5)

- [2604.27138](https://arxiv.org/abs/2604.27138). *RCMAES: A Robust CMA-ES Variant for CEC2026 Competition*. Apr 2026.
- [2607.26642](https://arxiv.org/abs/2607.26642). *AlphaSchema: Exploring the Space of Trading Semantics for LLM-Based Alpha Mining*. Jul 2026.
- [2611.04555](https://arxiv.org/abs/2611.04555). *CosmosAlpha: Multi-Relational Graph Search with Pareto-Guided Exploration for LLM-Driven Alpha Mining*. Nov 2026.
- [2612.13003](https://arxiv.org/abs/2612.13003). *Look-Ahead Bias and Point-in-Time Modeling in LLM-Based Financial Forecasting: A Survey*. Dec 2026.
- [2612.21541](https://arxiv.org/abs/2612.21541). *Corporate Bond Valuation with Machine Learning: Model Choice and Investment Performance*. Dec 2026.

### Foundational background (not opened for this review; no numbers taken from them)

- Markowitz (1952), *Portfolio Selection*: mean-variance.
- Rockafellar and Uryasev (2000): CVaR optimisation.
- Jagannathan and Ma (2003): long-only constraints as shrinkage.
- Ledoit and Wolf (2004), *Honey, I Shrunk the Sample Covariance Matrix*.
- DeMiguel, Garlappi and Uppal (2009): how hard equal weight is to beat.
- Bailey and López de Prado (2014): the deflated Sharpe ratio.
- López de Prado (2016): hierarchical risk parity.
- Harvey, Liu and Zhu (2016): multiple testing in return factors.
- Bailey, Borwein, López de Prado and Zhu (2017): the probability of backtest overfitting.
- Buehler et al. (2019): deep hedging.
