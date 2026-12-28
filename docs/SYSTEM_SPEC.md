# AutoTrader PRO — אפיון מערכת v2 (Self‑Learning Portfolio System)

> מסמך חי. v2 משקף את החלטות ה‑grill (4 סבבים, 16 החלטות) והופך את המערכת מ"אופטימייזר" ל**מערכת לומדת ומשתפרת בעצמה** שלומדת בסימולציה לפני כסף אמיתי.
> נכתב אחרי מעבר על הקוד (optimizer.ts, market.ts, research.ts, PortfolioView.tsx).

---

## 0. ההחלטות שקיבלת (DNA של המערכת)

| # | נושא | ההחלטה שלך |
|---|---|---|
| 1 | אוטונומיה | **לומדת חופשי בסימולציה**; כל נגיעה בכסף אמיתי דורשת אישור ידני |
| 2 | מנגנון למידה | **הכל בהדרגה**: כיול פרמטרים + משקלי‑מטא → ML → LLM שמנסח אסטרטגיות |
| 3 | לולאת למידה | **Paper/forward קודם** — אפס פקודות אמיתיות עד הוכחה |
| 4 | אופק | **לפי הגדרת המשתמש** (רב‑אופקי, אתה בוחר) |
| 5 | יקום נכסים | **ETFs + מניות בודדות** |
| 6 | מקור נתונים | **מספר מקורות + fallback** אמיתי — לעולם לא אקראי |
| 7 | קצב למידה | **מתואם לאופק** (אופק קצר = הערכה תכופה יותר) |
| 8 | מקור אסטרטגיות | **אוטומטי מלא לפול המועמדים** (sim‑only) |
| 9 | מבקר סופי | **Gemini** מבקר כל הצעה, ו־**Claude** כותב את הסקירה היומית מתוך סשן מתוזמן (בלי מפתח API) |
| 10 | סמכות המבקר | **יכול גם לכוונן** משקלים בגבולות (לא רק להעיר) |
| 11 | כלי מחקר | **שניהם** — קונסולה אינטראקטיבית + דוחות אוטומטיים |
| 12 | פונקציית מטרה | **רב‑ממדית**: Sharpe + drawdown + עקביות |
| 13 | DB | **Postgres על Railway** |
| 14 | לולאה אוטונומית | **Cron: מחזור יומי מלא + רענון תוך‑יומי** |
| 15 | תקציב LLM | **חסכוני**: Gemini לשגרה, ועדה רק על הצעות סופיות |
| 16 | סדר בנייה | **יסודות קודם (P0–P2)**, ואז לולאת הלמידה |

**עיקרון‑על (מהחלטות 1+3):** המערכת *חושבת, מציעה ולומדת* באופן עצמאי — אבל **לא נוגעת בכסף אמיתי בלי אישור שלך.** כל הלמידה קורית בסימולציה/paper.

---

## 1. אבחון הבעיות (למה המערכת היום לא עובדת) — תקציר

1. **"אקראי לחלוטין":** `generateFallbackHistory()` מייצר מחירים עם `Math.random()` כש‑Yahoo לא נגיש (נפוץ מ‑Railway). האופטימייזר רץ על רעש → כל לחיצה שונה. → **מתוקן ב‑P1** (מספר מקורות אמיתיים, בלי fallback אקראי).
2. **"לא משנה את התיק":** התוצאה לא נשמרת ולא מוחלת על תיק מתמשך; אין בכלל "תיק נוכחי". → **מתוקן ב‑P0** (מודל מצב ב‑DB).
3. **"חדשות לא משפיעות":** `optimizer.ts` לא מייבא את `research.ts` כלל. ניתוק מוחלט. → **מתוקן ב‑P3** (pipeline סיגנלים).

---

## 2. ארכיטקטורה — המוח הלומד

```
                      ┌─────────────────────────────────────────────┐
                      │          DATA LAYER (Postgres)              │
                      │  מחירים · סיגנלים · אסטרטגיות · ביצועים ·     │
                      │  תיק target/current · orders · ביקורות LLM   │
                      └───────────────┬─────────────────────────────┘
                                      │
   ┌──────────────┐   ┌──────────────▼──────────────┐   ┌──────────────────┐
   │ INGESTION     │──►│   STRATEGY POOL              │──►│  BACKTEST ENGINE │
   │ מחירים(רב‑מקור)│   │  אלגו קלאסיים + מועמדים       │   │  walk‑forward,   │
   │ מאקרו(FRED)   │   │  שה‑LLM ניסח אוטומטית         │   │  multi‑scenario, │
   │ מחקר(arXiv/   │   │  (sim‑only)                  │   │  past/present/   │
   │  Reddit/חדשות)│   └──────────────┬───────────────┘   │  future split    │
   └──────┬────────┘                  │                   └────────┬─────────┘
          │                           │                            │
          │ Research→Signals          │ הקצאות מועמדות             │ ציוני fitness
          │ (LLM מכמת כותרת→view)      ▼                            ▼ (רב‑ממדי)
          │                 ┌───────────────────┐        ┌───────────────────┐
          └────────────────►│  OPTIMIZER        │───────►│  SELECTION         │
                            │  MV/RP/BL/Mom     │        │  בוחר את הטובות    │
                            │  + views מהמחקר   │        │  לפי backtest      │
                            └───────────────────┘        └─────────┬─────────┘
                                                                   │ מועמד/ים סופי/ים
                                                                   ▼
                                                     ┌─────────────────────────┐
                                                     │  LLM COMMITTEE (סוף)    │
                                                     │  Gemini + סקירת Claude:  │
                                                     │  מבקרים + יכולים לכוונן  │
                                                     │  משקלים בגבולות          │
                                                     └─────────┬───────────────┘
                                                               │ הצעה + הנמקה
                                                               ▼
                                     ┌──────────────────────────────────────────┐
                                     │  LEARNING LOOP (מתואם‑אופק, cron)         │
                                     │  משווה תחזית מול תוצאה בפועל (paper) →     │
                                     │  מכייל פרמטרים ומשקלי‑מטא → משפר את עצמו   │
                                     └─────────┬────────────────────────────────┘
                                               │ המלצה בלבד
                                               ▼
                                     ┌──────────────────────┐
                                     │  אתה: אישור → Orders  │  (כסף אמיתי = אישור ידני)
                                     └──────────────────────┘
```

---

## 3. מודל הנתונים (Postgres) — הלב שהיום חסר

| טבלה | תפקיד |
|---|---|
| `prices` | היסטוריית מחירים רב‑מקור (עם `source` ו‑timestamp). רענון cron. **אין אקראי.** |
| `strategies` | כל אסטרטגיה בפול: סוג, פרמטרים, מקור (קלאסי/LLM‑generated), status (candidate/active/retired) |
| `backtests` | תוצאת כל backtest: אופק, תקופה, CAGR, vol, Sharpe, Sortino, maxDD, fitness רב‑ממדי |
| `signals` | סיגנלים מתוארכים מ‑Research/מאקרו (asset_class, direction, confidence, horizon, rationale) — audit trail |
| `portfolio_target` | התיק הרצוי שהמערכת ממליצה (משקלים, risk, horizon, תאריך) |
| `portfolio_current` | מה שמוחזק בפועל (paper או IBKR) |
| `orders` | פקודות שמגשרות current→target (proposed/approved/executed) |
| `llm_reviews` | ביקורות הוועדה: ציון, הערות, התאמות שבוצעו, הנמקה — להסבר ולמידה |
| `learning_log` | כל איטרציית למידה: מה שונה, למה, תוצאה אחרי. "למה המערכת השתנתה" |

---

## 4. לולאת הלמידה (איך המערכת משתפרת בעצמה)

**החלוקה עבר/הווה/עתיד (כפי שביקשת):**
- **עבר** = נתונים היסטוריים → אימון/כיול (train).
- **הווה** = נקודת ההחלטה → הקצאה מוצעת (decision point).
- **עתיד** = תקופה קדימה שעליה נמדדים → השוואת תחזית מול מציאות (out‑of‑sample / forward).

**Walk‑forward:** אף פעם לא בוחנים על נתונים שהמודל ראה. כל מחזור: אמן על עבר → חזה עתיד → כש"העתיד" הופך ל"הווה", השווה תחזית מול תוצאה → כייל.

**מה המערכת מכיילת (בהדרגה, החלטה 2):**
1. **עכשיו (P4):** פרמטרים של כל אלגו + **משקלי‑מטא** — כמה לסמוך על כל אלגוריתם לפי track record אמיתי ב‑paper.
2. **אחר כך:** מודל **ML** שחוזה תשואות/סיכון.
3. **בהמשך:** ה‑**LLM מנסח אסטרטגיות חדשות** → נכנסות לפול, נבדקות ב‑backtest, ומתווספות אם מנצחות.

**קצב (החלטה 7):** מתואם לאופק — אופק קצר מכייל תכוף, אופק ארוך לעיתים רחוקות. רץ ב‑cron (החלטה 14).

**בטיחות (החלטות 1+3):** כל הכיול קורה על paper. המערכת לא משנה תיק אמיתי לבד — רק ממליצה, ואתה מאשר.

---

## 5. ועדת ה‑LLM (המבקר הסופי)

- **מי (9):** Gemini. (את הסקירה היומית כותב Claude, ראה "Daily review bridge".) הוא מקבל את ההצעה הסופית + ההנמקה + מדדי ה‑backtest.
- **מה עושה (10):** מבקר, מדרג, **ויכול לכוונן משקלים בגבולות** (למשל ±5% לאפיק, לא לזרוק את התיק).
- **מתי (15, חסכוני):** רץ **רק על ההצעות הסופיות** (אחרי Selection), לא על כל מחזור. Gemini החינמי עושה את עבודת השגרה.
- **פלט:** ציון + הערות + התאמות + הנמקה → נשמר ב‑`llm_reviews`, ומזין את לולאת הלמידה הבאה.

---

## 6. Research → Signals → Portfolio (איך חדשות *כן* ישפיעו)

Pipeline בן 4 שלבים (היום מנותק לגמרי):
1. **איסוף:** arXiv/Reddit/חדשות + מאקרו מ‑FRED.
2. **תרגום לסיגנל:** LLM הופך פריט ל‑JSON מובנה: `{asset_class, direction, confidence, horizon, rationale}`.
3. **צבירה:** מיזוג לווקטור views לכל אפיק נכסים.
4. **הזרקה:** ה‑views נכנסים ל‑Black‑Litterman (שתוכנן לקבל views) → מטים משקלים *בגבולות*.

כך כותרת "הפד ניצי" הופכת להטיה מדודה בתיק — לא לקפיצה פרועה.

---

## 7. כלי מחקר (החלטה 11 — שניהם)

- **קונסולה אינטראקטיבית:** טאב מחקר עם שאילתות על ה‑DB, גרפים, ו‑**backtest sandbox** אד‑הוק (בחר אסטרטגיה/תקופה/אופק → הרץ → ראה עקומת הון).
- **דוחות אוטומטיים:** digest יומי/שבועי (ביצועים, מה השתנה, המלצות, מה הוועדה אמרה) — ל‑Telegram/מייל.

---

## 8. תוכנית בנייה מדורגת (יסודות קודם — החלטה 16)

| שלב | מה | תוצאה מוחשית | סטטוס |
|---|---|---|---|
| **P0** | Postgres + מודל מצב (9 טבלאות) | התיק מפסיק להתאפס; יש "תיק אמיתי" | ⬜ |
| **P1** | מקור מחירים רב‑מקורי + caching, **הסרת fallback אקראי** | מתקן את "האקראי" | ⬜ |
| **P2** | Backtest אמיתי + multi‑scenario לכל רמת סיכון, past/present/future | תשואה שנתית צפויה אמיתית לכל רמה | ⬜ |
| **P3** | Research→Signals→Optimizer (BL views) | חדשות מתחילות להשפיע | ⬜ |
| **P4** | לולאת למידה: כיול פרמטרים + משקלי‑מטא (walk‑forward, paper) | המערכת מתחילה להשתפר לבד | ⬜ |
| **P5** | פול אסטרטגיות אוטומטי (LLM מנסח) + Selection | אוספת גישות חדשות לבד | ⬜ |
| **P6** | ועדת LLM סופית (Gemini) וסקירה יומית של Claude + llm_reviews | חוות דעת + כיול בגבולות | ⬜ |
| **P7** | כלי מחקר (קונסולה + sandbox + דוחות) + cron אוטונומי | שימוש עצמאי יומי | ⬜ |
| **P8** | ML לחיזוי (שלב מתקדם) | שדרוג דיוק | ⬜ |
| **P9** | אבטחה/auth + מסלול IBKR live (אישור ידני) | מוכן לכסף אמיתי | ⬜ |

**מתחילים ב‑P0 + P1** — הם מתקנים ישירות את "אקראי" ו"לא נשמר", ובלעדיהם כל השאר (backtest, למידה) חסר משמעות.

---

## 9. מה עדיין פתוח (לא חוסם P0–P1)

- **מקורות נתונים מדויקים** (P1): Alpha Vantage כמקור ראשי (יש MCP) — נצטרך לבחור מקור גיבוי שני ו‑keys. אעלה כשנגיע.
- **רשימת מניות בודדות** (P5/P2): תספק רשימה, או שהמערכת תבחר universe לפי נזילות/מחזור.
- **מעבר ל‑live** (P9): סכום, תנאי‑סף, ואישור — בהמשך, לא עכשיו.

---

*v2 — אחרי grill בן 4 סבבים. הצעד הבא: P0 (Postgres + מודל מצב) ו‑P1 (מקור נתונים אמין). מחכה לאישורך להתחיל.*

---

## v3 — As built (2026-12-20)

### Round-5 decisions
| # | Topic | Decision |
|---|---|---|
| 17 | Sentiment sources | News (Google News RSS per asset), Reddit, StockTwits, optional Alpha Vantage news sentiment; arXiv feeds strategy generation, not per-asset views. Facebook / Instagram are out: no public API and scraping breaks their terms. |
| 18 | LLM routing | All server-side calls → Gemini. Claude runs only on the owner's Claude subscription, as a scheduled session that delivers the daily review over the bridge. No Anthropic API key is used or read. |
| 19 | Price providers | Yahoo → Twelve Data (key) → Alpha Vantage (key) → stored close. Never fabricated. Stooq dropped (JS challenge). |
| 20 | Stock universe | 19 US ETFs, 30 large US stocks, 10 large Tel Aviv stocks; editable in Settings. |

### Findings that changed the design
- **Yahoo rate-limits Railway's addresses (HTTP 429 on every request).** This was the root cause of the old "random" optimiser: every fetch failed and a `Math.random()` fallback filled in. The fallback is gone; a failed fetch is reported as failed.
- The previous Israeli tickers (`1159250.TA` …) do not exist on Yahoo — that universe never had real prices. Replaced with real TASE symbols quoted in agorot (ILA) and converted to USD with the stored USD/ILS rate.
- A keyed provider is therefore required for a continuous feed from Railway (`TWELVEDATA_API_KEY`). Initial history was loaded through the token-protected `/api/data/ingest` endpoint.

### Flow
```
prices (provider chain → Postgres)          signals (news / Reddit / StockTwits → score·confidence)
        │                                              │
        ▼                                              ▼
 strategy pool (≈46 systematic + LLM candidates)   per-asset view ∈ [-1, 1]
        │  × risk levels 1–10                          │
        ▼                                              │
 walk-forward backtest, costs, no lookahead            │
 split: past (train 50%) / present (validation 25%) / future (test 25%)
        │                                              │
        ▼                                              │
 selection = 0.4·fit_train + 0.6·fit_val − 0.25·|Δ| + 0.15·ln(trust)
        │                                              │
        ▼                                              ▼
 base weights ───────────────► sentiment tilt (risky sleeve only, ±5pp per asset, strength learned)
                                        │
                                        ▼
                         critique (Gemini): score, concerns, ±5pp per asset, ≤15pp total,
                         cannot exceed the risk cap or the 8% single-stock cap
                                        │
                                        ▼
                proposal → investor approves → order plan for manual review (IBKR)
                                        │
                                        ▼
        paper portfolio follows every proposal; forecasts graded after 7–30 days;
        strategy trust (exponentiated gradient), tilt strength and forecast bias updated
```

### Daily review bridge
1. The nightly run (22:30 UTC, weekdays) saves the strategy portfolio and a review packet: starting weights, facts with ids, prompt, deadline (90 minutes).
2. A scheduled Claude session calls `GET /api/bridge/review`, writes the review and sends it to `POST /api/bridge/review` as `{"targetId": 1, "review": {"summary": "...", "changes": [{"symbol", "delta", "reason", "evidence": ["E1"]}]}}`.
3. The backend treats the delivery as outside input: only known symbols, only changes that quote a non-price fact about that security, and only inside the review limits. The result is saved beside the strategy portfolio.
4. A job runs every 5 minutes. If the deadline passed without a delivery, Gemini writes the review from the same packet. A later Claude review replaces Gemini's while that daily portfolio is still the newest.
5. The paper portfolio is rebalanced once the review is in.

Access uses the Financial Hub's scheme: `BRIDGE_TOKEN` on the backend, sent in the `X-Hub-Token` header. A repeated delivery returns `"status": "exists"` and changes nothing.

### How web messages enter the model
`view(asset) = Σ score·confidence·sourceWeight·0.5^(age/3d) / (Σ confidence·sourceWeight·0.5^(age/3d) + 2)`
- `score` ∈ [-1, 1] from the LLM classifier (lexicon fallback, StockTwits' own bullish/bearish tag, Alpha Vantage's score).
- `confidence` is low for memes, jokes and vague text. Source weights: news 1.0, Alpha Vantage 1.0, StockTwits 0.5, Reddit 0.4.
- The `+2` shrinks assets with only a few mentions toward zero.
- The view multiplies the asset's weight by `1 + strength·view`, capped at ±5 percentage points, renormalised inside the risky sleeve so the risk level is unchanged.
- Sentiment cannot be backtested honestly (no historical archive), so it is bounded and judged forward: each proposal records a forecast with and without the tilt, and `strength` moves ±0.05 depending on which did better.

### API (backend `src/routes/engine.ts`)
`/api/system/status`, `/api/data/health|refresh|ingest`, `/api/quote/:symbol`, `/api/universe`, `/api/profile`, `/api/strategies[/propose]`, `/api/scenarios/run|latest`, `/api/backtest/run`, `/api/signals[/:symbol|/collect]`, `/api/target/latest|active|history|:id[/approve|/plan]`, `/api/optimize`, `/api/paper`, `/api/learning`, `/api/cycle/run|status`, `/api/sql[/schema]`.

### Known gaps (next)
1. No API authentication — required before live trading or sharing the URL.
2. Survivorship bias: today's large caps are backtested as if known in 2014 (a 4%/yr haircut per unit of stock weight is applied in selection; point-in-time constituents would be the real fix).
3. No tax or FX-hedging model (US vs IL), no dividend-withholding treatment.
4. Selection-bias correction is structural (held-out test, stability penalty) but not statistical (deflated Sharpe / White's reality check).
5. Monthly rebalance only; no intraday or event-driven logic.
6. ML return model (phase P8) not built — learning is calibration + trust weights + LLM-proposed strategies.
7. Live IBKR execution still needs a running Client Portal gateway.

---

## v4 — components added after the first production run

| Gap found in v3 | What was built | Where |
|---|---|---|
| No API authentication | Optional `API_TOKEN` on every backend route (health and ingest excepted), per-client rate limiting, dashboard login (`DASHBOARD_PASSWORD`), key forwarded server-side only (`BACKEND_API_TOKEN`) | `backend/src/auth.ts`, `dashboard/middleware.ts`, `dashboard/lib/session.ts`, `dashboard/lib/backend.ts` |
| The best of hundreds of backtests is optimistic | Deflated Sharpe Ratio and Probability of Backtest Overfitting (CSCV, 8 blocks) per risk level, on train+validation only; a luck-adjusted return | `backend/src/engine/robustness.ts` |
| A single winner can be a lucky winner | Equal blend of the top three non-blend strategies, used when the winner is flagged fragile (PBO > 0.4) or the blend outscores it | `runScenarios` in `scenarios.ts` |
| No tax or currency model | Capital-gains tax on realised gains (average cost, losses carried forward, costs deductible, settled yearly) and the curve restated in ILS with the stored USD/ILS series | `simulate` in `backtest.ts`, `investorView` in `scenarios.ts` |
| No ML return model | `ml_ridge` family: ridge regression of next-month relative return on six price features, refitted on past data at each rebalance; inspectable via `/api/ml/explain` | `strategies.ts` |
| No scheduled reports | Digest written after every cycle, stored in `reports`, shown in the Learning tab, sent to Telegram when configured | `backend/src/engine/report.ts` |
| Google Finance tab failed on quota errors | Falls back to stored prices and collected headlines (with an LLM summary when one answers) and labels the answer as such | `backend/src/services/google-finance.ts` |

### Still open

- **Continuous prices** need a keyed provider (`TWELVEDATA_API_KEY`). Yahoo refuses Railway's addresses, and no key-less source was found that permits automated access.
- **Survivorship bias**: the stock universe is today's large caps. It is only handled by the 4% return haircut in the fitness function; point-in-time index membership is not available.
- **Tax model simplifications**: dividends and the Israeli inflation adjustment are not modelled; ILS figures are before tax.
- **Learning loop**: forecasts are graded 7–30 days after they are made, so real-outcome learning starts only after the first evaluation date.

## v5 — portfolio book, new optimisers, daily run that finishes (2026-12-22)

User workflow: [USER_GUIDE_HE.md](USER_GUIDE_HE.md). Evidence: [research/LITERATURE_REVIEW.md](research/LITERATURE_REVIEW.md), [research/SUMMARY_HE.md](research/SUMMARY_HE.md).

| Part | As built |
|---|---|
| Tabs | Portfolios, Optimize, Market, Backtest. A portfolio opens at `#portfolio/<id>` with Overview, Analysis, Accounts, News |
| Methods | Added `pso`, `cem`, `schur_hrp`, `ml_ensemble`, selectable in Optimize, plus a plain-PSO control |
| Optimize | Background job: `POST /api/optimize`, `GET /api/optimize/status`, `GET /api/methods` |
| Daily run | Mon–Fri 22:30 UTC. One daily portfolio per day; a run interrupted or missed is caught up at boot |
| Archive | A daily portfolio below the SPY/BND mix over the default period (3 years) is archived with its reason. Chosen, pinned and hand-made ones are exempt. Restoring pins |
| Accounts | SEC EDGAR for US filers and dual-listed Israeli companies. Other TASE companies have no accounts |
| Opinion | Gemini with Google Search. Google Finance has no public API for this |
| Options | Black–Scholes estimate of a SPY put hedge. Information only |

**Results are not comparable with v4.** `min_variance`, `max_utility`, `equal_weight` and `inverse_vol` now screen large universes first (at most 40 names for the last two), so a proposal can be held with a small account.

**Limits:** backtests of today's weights use hindsight; browser notifications need the app to be open; TASE charts are drawn from stored prices because the TradingView embed does not serve them.

## v6 — one flow, one calculation (2026-12-23)

| Area | What |
|---|---|
| Money | `engine/valuation.ts` is the only place that values portfolios and the autopilot. A saved portfolio is bought once at the close of the day it was saved and held; each holding's contribution is its weight times its return, so they add up to the total. The autopilot trades, so its figure is start + market − costs |
| Freshness | `updatedAt` is the last successful price fetch; `priceDate` is the median close date of the holdings |
| Missing days | `fillGaps` asks the keyed provider for sessions Yahoo left out in the last two weeks, for SPY, BND and followed symbols only |
| News | `data/newsFilter.ts` drops abuse, adverts, trade calls, empty posts and repeats, and names the publisher. `GET /api/market/news?scope=all&social=1`; the default is followed symbols and publishers only. The daily review reads the same filtered list |
| Tabs | Portfolios, Build, Ideas, Market. Build replaces Optimize and Backtest (old links still open it). A result is a draft (`portfolio_targets.draft`) until `POST /api/portfolios/:id/track` |
| Delete | Confirmation, then undo for up to an hour through `POST /api/portfolios/:id/undelete` |
| Language | The interface is English only |

## v7 — fewer changes, learning models, alerts (2026-12-24)

**Switching rule** (`engine/switching.ts`). The nightly search still finds the best strategy, but the followed portfolio changes only when the new strategy beats the held one with at least 90% confidence. Confidence is a block bootstrap of the difference in daily returns over the learning window. The same strategy refreshes its weights every 28 days. A switch must also be expected to earn more than its trading costs and tax, counting on only half of the past advantage. Changing the settings always picks again. A kept night stores the pick as a hidden `candidate` draft, so the investor can still track it.

Walk-forward test from March 2019 on 67 strategies, 0.4% a switch, SPY 14.9% a year in the same period:

| Rule | Investor's mix (US 30, Israel 45, world 25) | Default mix | No country limits |
|---|---|---|---|
| Always take the top strategy | 2.6% (40 switches) | 6.6% | 8.4% |
| 90% confidence | 8.7% | 20.5% | 26.5% |
| 70% confidence | 11.3% | not run | not run |
| Never switch | 14.2% | not run | not run |

Only companies in the indexes today are in the data, so every return above is too high. The comparison between the rules is the useful part.

**Learning models** (`engine/learners.ts`). Refitted on past prices only; each averages its scores over today, two and four weeks ago.

| Model | Source | Return a year 2021–2026, funds | Stocks |
|---|---|---|---|
| Learning to rank (LambdaMART) | arXiv 2012.07149 | 12.3% | 3.5% |
| LSTM trained on the Sharpe ratio | arXiv 2603.01820 | 15.2% | 6.6% |
| Model that selects its own model (ATOMS) | arXiv 2512.23596 | 10.7% | 1.1% |
| Bull and bear regimes (jump model) | arXiv 2402.05272 | 7.9% on a diversified mix | 13.8% on momentum |
| SPY | | 13.7% | |
| Existing 12-month momentum | | 16.9% (top 3) | 24.5% (top 12) |

On stocks none of them beats plain momentum. They compete in the pool like every other strategy and are used only when they win.

**Alerts and notifications** (`engine/watch.ts`). Sharp drops relative to a stock's own volatility, new filings, results within a week, missing prices, portfolios 5 points behind SPY after 20 sessions, and changes of portfolio. Web push goes to registered devices from 08:00 to 22:00 Israel time.

**Also new:** whole-share buy list in two currencies (`engine/buylist.ts`), comparison chart (`race()` in `engine/valuation.ts`), gap to SPY on every portfolio, Home screen, search, light and dark themes, installable app.

**API added:** `GET /api/race`, `GET /api/following`, `GET /api/portfolios/:id/buylist`, `GET /api/holdings/alerts`, `POST /api/holdings/alerts/seen`, `GET /api/push/key`, `POST /api/push/devices`, `POST /api/push/devices/remove`.

## v8 — total wealth over the bridge (2026-12-24)

Muse delivers three data sets with `BRIDGE_TOKEN`: company shares (`rsu`), the IBI account with tax figures (`ibi`), and net worth (`networth`). Format and rules: [BRIDGE_SCHEMA.md](BRIDGE_SCHEMA.md).

| Part | Where |
|---|---|
| Format, checks, JSON Schema from one definition | `backend/src/wealth/format.ts` |
| Storage (`public.wealth_documents`), corrections, status, erase | `backend/src/wealth/store.ts` |
| Israeli tax as a pure function of a whole year | `backend/src/wealth/tax.ts` |
| Net worth, sell plan, annual return, losses, the rule for the picks | `backend/src/wealth/view.ts` |
| Applying the rule to weights | `backend/src/wealth/limits.ts` |
| Screen | `dashboard/app/components/WealthView.tsx` |

**Tax.** The cost of a sale is the tax of the year with it minus the tax without it. Brackets of 2025 and 2026; 25% on gains; surtax of 3% above 721,560 shekels of total income, and 2% more on investment income that passes the same amount by itself. In the section 102 capital track the 30-day average before the grant is taxed as salary and the rest as a gain once 24 months have passed; before that, all of it is salary. Gains in foreign currency count only without the exchange-rate part. National Insurance is not included. A year without settled rules uses those of 2026 and is marked. Sources and open questions are listed in the app.

**Sell plan.** For a company above the limit, blocks past their 24 months go first, lowest rate first, then blocks on the day they get there. In the last 60 days of a year a sale moves to January when that saves more than 1% of its value.

**Picks.** `wealthRule()` leaves out a company whose held shares plus the next 12 months of vesting pass the limit (10% of savings, pension and investments). Stocks with a correlation of 0.6 or more to it, and funds with 0.85 or more, are held to 15% together. What is taken out goes to the broad fund of the same region. The rule is part of the settings a followed portfolio is compared with, so a change of it can replace the portfolio. It is applied in code after the strategy and again after the review.

**Privacy.** No figure goes to a model prompt, a log line or an error message. Validation problems name fields only. Alerts carry no amounts.

**API added:** `POST /api/bridge/wealth` (`?dryRun=1`), `GET /api/bridge/wealth`, `GET /api/bridge/wealth/schema`, `GET /api/wealth`, `PUT /api/wealth/settings`, `DELETE /api/wealth`.

## v9 — steadier portfolio, open ranking, kept backtests, automatic analyst log (2026-12-26)

**Cause of the 50% move on 24 December.** A backtest in Build also saved its settings for the nightly run, and new settings skipped the confidence and cost tests. Both are fixed: only `PUT /api/profile` changes the nightly settings, and it moves the same strategy inside the new limits.

**Switching rule** (`SWITCH_RULE` in `engine/switching.ts`, replaces the one in v7). All four must hold: 90% confidence, 2 points a year ahead, expected gain (half of the past lead) above trading costs and tax, 28 days since the last change. New settings waive only the 28 days. The monthly update runs only when at least 5% of the money would move. Each decision stores its `checks`, turnover and cost, and Home shows them. The news review of a kept portfolio may move 10% at most and add one holding.

Replay from February 2019, average of five starting days, SPY 14.9% a year. It replaces the table in v7, which used one starting day:

| Rule | US 30, Israel 45, world 25 | Default mix | No country limits | Switches a year (first mix) |
|---|---|---|---|---|
| Always take the top strategy | 11.8% | 15.1% | 19.2% | 1.5 |
| 90% confidence | 13.0% | 17.5% | 21.8% | 0.2 |
| 90%, 2 points, 28 days (used) | 12.7% | 17.5% | 21.8% | 0.1 |
| Never switch | 11.9% | 15.4% | 18.6% | 0 |

Only companies in the indexes today are in the data, so the returns are too high. The comparison between the rules is the useful part.

**Ranking** (`scoreParts`, `rankRows` in `engine/scenarios.ts`). Score = 40% of the early learning years + 60% of the later ones − 25% of the gap between them, plus trust from past forecasts when there is no learning cut-off. The order follows the score with no exceptions, and the page shows each part. Returns after the learning years are shown but not used.

**Repeatable.** The same prices give the same ranking. Random draws are seeded by the decision date, learning models train once per quarter or half-year on a fixed window of the whole market, and remembered results are reused only when their prices match (`optimizers.ts`, `backtest.ts`, `recall.ts`). `sameScenarios` reuses any finished search under the same limits for 20 hours.
**Backtests** (`engine/builds.ts`, table `build_runs`). Every run is kept with its settings, up to three options and the ranking. The form is saved as a draft.

**Analyst log** (`engine/ratings.ts`, `engine/headlines.ts`, `data/yf_ratings.py`). Two free sources, no key:

- Yahoo Finance: rating changes of the last 90 days for the US stocks in the portfolios and the picks of the last week. What Yahoo sends to a server can be weeks old (on 26 December its latest was from 12 November), so the page shows that date.
- The headlines collected every night, for any stock. One counts only when it names one known firm, the company, and a rating or a price target.

One opinion per firm and stock within three days. Entry is the first close after publication; a rating after 21:00 UTC counts from the next day. A buy is right when it beats SPY, a sell when it falls behind; a hold or a bare price target is not scored. There is no free rating feed for Tel Aviv listings or funds.

**API added:** `GET /api/build`, `PUT /api/build/draft`, `GET /api/build/:id`, `POST /api/build/:id/track`, `POST /api/picks/refresh`. `POST /api/optimize` no longer changes the profile, and its result is `{ id, targetId }`.

## v10 — one flow, owner controls, fairer backtest, full market (2026-12-26)

**Words.** *Autopilot* is the one paper portfolio the system manages. *Watching* holds what the owner added; the system never changes or removes those. *Backtest* and *Check* save nothing on Home. These replace Tracked, Followed, Pinned and Mine.

| Tab | Question it answers | What the owner does |
|---|---|---|
| Home | How are my portfolios doing, and do I need to act? | Answers **Needs you**, opens What to buy or Controls |
| Build | Which portfolio fits me? | Sets a plan and runs a backtest, or checks an own mix; presses Watch |
| Ideas | What do others recommend? | Compares, checks or watches |
| Market | What exists, and what is moving? | Looks things up: table, heatmap, index pages, commodities, news |
| Wealth | What do I really own? | Reads; Muse delivers the figures |

**Owner controls** (`engine/autopilot.ts`, `engine/rules.ts`). Automatic or Ask me first, Pause until a date, Undo, a plan, and rules: never hold, at most, at least, for a security or a whole sector including its funds. Rules end after 90 days unless chosen otherwise and never change a backtest. Every change is previewed with what moves and what it costs (`POST /api/autopilot/preview`), then made (`/apply`). Undo is free until new closing prices arrive. A declined change is not asked again for 28 days.

**Needs you** (`engine/inbox.ts`): plan not set, a change waiting for approval, a rule about to end, missing Wealth deliveries, prices not arriving. Each says what happens without an answer.

**Check an idea** (`engine/check.ts`, `POST /api/check`): risk against the plan, past return against SPY and Autopilot, overlap, limits and rules it breaks, and a version that fits the rules.

**Fairer backtest** (`data/members.ts`, table `index_members`). A US stock can be bought only on days it was in the S&P 500 or Nasdaq 100. Earlier versions let today's index members be bought for the whole past, which flattered every stock strategy. Same prices, learned to 2020, tested January 2021 to December 2026, SPY 13.9% a year:

| Risk 5 | Return a year in the test years |
|---|---|
| Before: winner (12-month momentum, top 8) | 22.0% |
| Now: winner (blend of three) | 8.9%, worst drop 17.2% |
| Now: 6-month momentum, top 8 | 12.5% |

About 140 companies that left an index have no free prices, and Tel Aviv has no membership history, so a small upward bias remains.

**What keeps the test clean.** Weights on each day use only earlier prices; the strategy is chosen only on the learning years; trust from past forecasts and index membership no longer leak later knowledge. Build counts how many plans were tried on the same test years and warns from four, because picking the best of many tries is a form of overfitting no split can prevent. Results since a portfolio was added are the only clean test.

**Silver and copper** (SLV, CPER) were tested as holdings and left the top score unchanged or slightly lower (risk 5: 1.212 against 1.216; risk 7: 1.351 both), so all new commodities are view only.

**Market data.** `GET /api/market/table` returns every security with price, changes, size, volume, P/E and index membership; `GET /api/market/history/:symbol` an index line. Quotes come from Yahoo through `yfinance`; index lists from Wikipedia, checked monthly.

**API removed:** `POST /api/profile/preview` (use `/api/autopilot/preview`).

**Pages during a calculation** (`engine/courtesy.ts`). Backtests, reviews and the nightly run share one thread with the pages, so they step aside while a page is being served, for at most 0.4 seconds at a time. A full search takes about 18 minutes on the live server.

**Real money** (`wealth/account.ts`). The IBI account from the bridge is shown on Home and in the comparison, apart from the paper portfolios. `liveIbi` is the one place that brings a statement to today's prices; Home, Wealth and the total-wealth rule all use it. The return is chained from delivery to delivery, so deposits do not count. A holding the app did not know is added as view only and is never picked. Results the broker displays (`realized`) are kept apart from tax figures (`taxYears`).

## v11 — index core, a small extra part, a crash in the learning years, fair comparison (2026-12-28)

| Part | Rule | Code |
|---|---|---|
| Index core | Shares part = `0.2 + 0.08 × risk`. US share: 75% SPY, 25% QQQ. Israel: EIS. World: EFA and EEM. The rest is BND. A region whose fund did not trade yet gives its share to the others | `coreWeights` in `engine/core.ts` |
| Extra part | 0%, 15% or 30%. A strategy qualifies only if it earned more than the same index funds at the same risk in both halves of the learning years, with 90% confidence on its own. 30% needs 90% confidence after allowing for every strategy tried (block bootstrap of the best of all) | `trial`, `certainty`, `extraShare` |
| Longer learning | Funds and USD/ILS are stored from July 2004 and tests start in May 2007. Stock prices start in December 2014, so before that strategies choose funds only. A strategy that did not run through all the learning years cannot be the extra part, which today excludes learning models that need a longer warm-up | `loadLongHistory`, `CORE.from` |
| Same risk | SPY and BND mixed to swing as much as the portfolio did over the period shown, at most 100% SPY. For results of a few days, by the share of bonds held | `sameRisk`, `matchedBenchmark` |
| Autopilot | Moves to the index core once, then follows the usual switch rule. Undo is remembered | `decideSwitch` |

The rule was fixed before the years after 2020 were looked at, and those years play no part in it.
First full run (risk 5, US 65 / Israel 20 / world 15, learning to 2020): 6 of 68 strategies beat the same risk in both halves, none with 90% confidence, so there is no extra part.
2021–2026 a year: index core 7.5%, SPY and bonds at the same risk 8.4%, SPY 13.9%. Worst falls 22%, 21% and 24%.
