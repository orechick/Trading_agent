# Wealth bridge: what Muse delivers

Version 1. The app consumes these figures. It never signs in to E*TRADE, IBI, a pension site or a bank, and it refuses anything that looks like login details.

## How to deliver

| | |
|---|---|
| Send | `POST https://backend-production-6d31c862.up.railway.app/api/bridge/wealth` |
| Header | `X-Hub-Token: <BRIDGE_TOKEN>`, the token already used for the daily review. It is in Railway, service `backend`, tab Variables. Keep it in Muse's secret store, never in a chat |
| Body | One JSON object per data set, UTF-8, up to 2 MB |
| Test first | The same call with `?dryRun=1` checks everything and stores nothing |
| Last deliveries | `GET /api/bridge/wealth`: dates and open points, no figures |
| Exact rules | `GET /api/bridge/wealth/schema`: JSON Schema, made from the code that checks the deliveries |

| Data set | Source | When |
|---|---|---|
| `rsu` | E*TRADE | Every weekday, after the US close |
| `ibi` | IBI account and tax reports | Weekly; every weekday from December 15 to 31 |
| `networth` | Financial Hub | Monthly, and after a large change |

## Rules for every delivery
1. **Send the full picture every time**, not the changes. A grant or an account that is missing counts as gone.
2. **Unknown is `null`, never a guess and never 0.** Every field below has to be present.
3. **Dates** are `YYYY-MM-DD`; times are ISO 8601 with a time zone.
4. **Money** is a plain number in the unit in the field name: `...Usd` in dollars, `...Ils` in shekels. Never agorot. Losses and debts are positive numbers.
5. **Shares** are in today's count, after splits. Fractions are allowed.
6. **Parts and rates** run from 0 to 1: `0.045` is 4.5%.
7. **Ids** (`grantId`, `vestId`, `saleId`, `id`) stay the same in every delivery. Use your own labels, not account numbers.
8. **Never send** passwords, codes, cookies, keys, ID numbers, account numbers, email addresses or street addresses. The app refuses the whole delivery.
9. **Corrections:** send the same `asOf` again. It replaces the earlier one. The same content twice changes nothing.

## Answers

| HTTP | `status` | Meaning |
|---|---|---|
| 200 | `saved`, `replaced`, `exists`, `valid` | Accepted. `valid` is a test run. `warnings` lists open points by field; `current` is false when a newer day is already stored |
| 400 | `refused` | Not JSON |
| 401 | | Wrong token. Stop and tell the owner |
| 413 | `refused` | Larger than 2 MB |
| 422 | `refused` | `problems` lists field and reason. Nothing was stored: fix and send all of it again |
| 429, 500, 503 | | Try again after a few minutes |

Answers name fields, never values.

## Every delivery starts like this
```json
{
  "schemaVersion": 1,
  "dataset": "rsu",
  "asOf": "2026-12-24",
  "deliveryId": "rsu-2026-12-24",
  "source": { "name": "E*TRADE stock plan", "retrievedAt": "2026-12-25T05:00:00Z" },
  "verified": { "by": "Muse", "at": "2026-12-25T05:10:00Z", "checks": ["held shares match the account page"] },
  "complete": true,
  "data": {}
}
```
`complete: true` means the totals must add up, or the delivery is refused. Send `false` only when something is known to be missing; a mismatch then becomes a warning.

The figures in the examples below are invented.

## 1. `rsu`
```json
{
  "salesCompleteSince": "2025-01-01",
  "grants": [{
    "grantId": "ISRG-2023-02", "symbol": "ISRG", "grantDate": "2023-02-15", "sharesGranted": 100,
    "plan": "102-capital",
    "trusteeDepositDate": "2023-03-01", "holdingPeriodEndsOn": "2025-03-01", "avgPrice30dBeforeGrantUsd": 60.0,
    "vests": [
      { "vestId": "1", "date": "2024-02-15", "shares": 60, "status": "vested", "fmvUsd": 100.0,
        "sharesWithheld": 0, "sharesSold": 20, "sharesHeld": 40, "taxWithheld": [] },
      { "vestId": "2", "date": "2027-02-15", "shares": 40, "status": "scheduled", "fmvUsd": null,
        "sharesWithheld": 0, "sharesSold": 0, "sharesHeld": 0, "taxWithheld": [] }
    ]
  }],
  "sales": [{ "saleId": "S-1", "grantId": "ISRG-2023-02", "vestId": "1", "date": "2026-03-10", "shares": 20,
    "priceUsd": 110.0, "feesUsd": 5.0, "taxWithheld": [{ "kind": "capital_gains", "amount": 900, "currency": "ILS" }] }],
  "dividends": [{ "date": "2026-09-10", "symbol": "AMAT", "amountUsd": 12.0, "usWithheldUsd": 3.0 }],
  "positions": [{ "symbol": "ISRG", "sharesHeld": 40 }]
}
```
- `plan`: `102-capital`, `102-income`, `102-no-trustee`, `other` or `unknown`. **This decides the tax**, so take it from the grant letter or the trustee's statement.
- `holdingPeriodEndsOn` and `avgPrice30dBeforeGrantUsd`: as the Israeli trustee states them. If they are `null`, the app counts 24 months from the deposit and estimates the average from its own prices.
- `status`: `vested`, `scheduled` or `cancelled`. List all vests of a grant; their shares add up to `sharesGranted`.
- For a vested line, `sharesWithheld + sharesSold + sharesHeld = shares`.
- `taxWithheld.kind`: `income_tax`, `capital_gains`, `national_insurance`, `health`, `us_withholding` or `other`.
- `sales`: every sale since `salesCompleteSince`, split by vest. Please go back to 2025-01-01 at least.
- `positions`: one line per company, copied from the account page. It is the check on everything above.

## 2. `ibi`
```json
{
  "positions": [{ "securityId": "604611", "symbol": "LUMI.TA", "name": "Leumi", "kind": "stock", "currency": "ILS",
    "quantity": 1000, "costBasis": 30000, "costBasisIls": 30000, "marketValueIls": 52000, "equityShare": null, "region": "il" }],
  "cash": [{ "currency": "ILS", "amountIls": 9000 }],
  "totalValueIls": 61000,
  "taxYears": [{
    "year": 2026, "status": "interim", "through": "2026-12-20",
    "gainsIls": 12000, "lossesIls": 2000, "foreignGainsIls": 0, "foreignLossesIls": 0,
    "dividendsIls": 800, "interestIls": 200, "taxOnGainsIls": 2500, "taxOnIncomeIls": 250, "foreignTaxIls": 0,
    "saleProceedsIls": 90000, "lossCarriedInIls": null
  }]
}
```
- `kind`: `stock`, `etf`, `fund`, `bond`, `money_market` or `other`. `region`: `us`, `il`, `world` or `null`.
- `costBasis`: total paid for what is still held, in the security's currency. `costBasisIls`: the same at the exchange rates of the purchase days. Both are needed, because a loss that comes only from the exchange rate does not count.
- `equityShare`: the part of a fund that is in shares.
- `taxYears`: please send both 2025 and 2026. `status` is `final` once form 867 is out, with `through` on December 31.
- `lossCarriedInIls`: losses from earlier years confirmed by a **filed** return. Send 0 only when that is confirmed.

Optional fields, for what the account page shows before the tax reports are in:
- `marketValue` on a position and `amount` on a cash line: the same figure in its own currency. With `amount`, foreign cash follows the exchange rate.
- `realized`: the results the broker displays, in their own currency. `gains` and `losses` are `null` when only the net is known. Never convert these into `taxYears`: the app shows them as they are and works out no tax from them.
```text
"realized": [{ "year": 2026, "currency": "USD", "through": "2026-12-20", "net": 800, "gains": 1000, "losses": 200, "note": null }]
```
- List **every** holding, money-market and shekel funds included. When positions and cash do not add up to `totalValueIls`, send `"complete": false`. The app then shows the difference to the owner as not listed.

## 3. `networth`
```json
{
  "assets": [
    { "id": "home", "name": "Home", "category": "home", "valueIls": 2000000, "valuedOn": "2026-11-30", "method": "estimate",
      "covers": null, "equityShare": null, "foreignCurrencyShare": null, "availableFrom": null },
    { "id": "pension-1", "name": "Pension", "category": "pension", "valueIls": 300000, "valuedOn": "2026-11-30", "method": "statement",
      "covers": null, "equityShare": 0.5, "foreignCurrencyShare": 0.3, "availableFrom": null },
    { "id": "etrade", "name": "Company shares", "category": "employer_shares", "valueIls": 80000, "valuedOn": "2026-11-30", "method": "market",
      "covers": "rsu", "equityShare": 1, "foreignCurrencyShare": 1, "availableFrom": null }
  ],
  "liabilities": [{ "id": "mortgage-1", "name": "Mortgage", "category": "mortgage", "balanceIls": 900000, "asOf": "2026-11-30",
    "annualRate": 0.045, "linkage": "prime", "monthlyPaymentIls": 5200, "endsOn": "2045-01-01" }],
  "totals": { "assetsIls": 2380000, "liabilitiesIls": 900000, "netWorthIls": 1480000 },
  "income": [{ "year": 2026, "employmentTaxableIls": 400000, "estimated": true }]
}
```
- Asset `category`: `home`, `real_estate`, `pension`, `gemel`, `study_fund`, `brokerage`, `employer_shares`, `cash`, `deposit`, `vehicle` or `other`. For the home, the name is just "Home".
- `method`: `statement`, `appraisal`, `estimate` or `market`.
- `covers`: `"rsu"` on the E*TRADE line and `"ibi"` on the IBI line. The app then uses the detailed data for them and does not count them twice.
- Company shares count vested shares only. Unvested shares belong in `rsu`.
- `equityShare`: the share of the fund's track that is in stocks. Without it that money is shown as "Not known".
- Liability `category`: `mortgage`, `loan`, `credit` or `other`; `linkage`: `none`, `cpi`, `prime`, `fx`, `mixed` or `null`.
- `income`: taxable salary for 2025 and 2026, without amounts from share sales. It decides the tax bracket. If it is empty, the app assumes the highest one.

## What the app does with it
- **IBI account:** shown on Home as real money, apart from the paper portfolios, and in full under Wealth. Between deliveries the app uses its own closing prices, but only for a holding whose price agrees with the statement. The result is measured in dollars from the first delivery, next to SPY, and money paid in or taken out does not count as a gain or a loss. The app never trades this account.
- **Wealth tab:** net worth, where the risk is, which company shares to sell and when with the estimated tax, the figures for the annual return, and losses worth taking before December 31.
- **Nightly portfolio:** leaves out a company that is above the owner's limit (10% to start with) and keeps shares that move closely with it to 15% together. Needs `rsu` and a `networth` younger than 120 days.
- **Privacy:** the figures stay in the app's own database table. They are not sent to Gemini or any other outside service, not included in the daily review, and not written to logs. The owner can erase all of it in the Wealth tab.
