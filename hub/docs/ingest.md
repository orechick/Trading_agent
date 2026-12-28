# Sending data to the Financial Hub (schemaVersion 1)

The agent signs in to the financial sites itself. The Hub receives dated numbers and source documents, never credentials.

**Authentication:** `Authorization: Bearer hubc_…`, a code of type "Muse" created on the Hub's *חיבור חשבונות* page. It can list account names and send data. It cannot read amounts or files.

| Call | Purpose |
|---|---|
| `GET /api/ingest` | Accounts and loans that exist: ids and names, no amounts |
| `POST /api/ingest` | One pull of data. Use `"dryRun": true` first: everything is checked and nothing is kept |
| `POST /api/ingest/documents` | One source document for the vault, at most 3 MB |

## Rules

- Dates are `YYYY-MM-DD`. Amounts are plain numbers. Percentages are percent: `0.52` means 0.52%.
- `pulledAt` is when the agent read the site. `asOf` is the date the site says the figure is correct for. Both are stored with every value.
- **Leave out what the site does not show. Never estimate.** Missing fields come back in `missing` and are shown as missing in the Hub.
- Sending the same pull twice changes nothing.
- Each item stands alone: a bad one comes back as `failed`, and the others are kept.
- A balance or share count that moved by more than about 40% comes back as `held`, and waits for the user's approval.
- A payload with a field such as `password`, `otp`, `token` or `cookie` is refused as a whole.
- `externalRef` is the agent's own stable reference, for example the last 4 digits of the account number. Never send a full ID number.
- If an item fails with "accounts fit", send `accountId` from `GET /api/ingest`, or `"new": true` for an account the Hub does not have.

## What comes from where

| Data | Site | Section |
|---|---|---|
| ISRG shares, grants, vests, sales, tax | E*TRADE | `rsu`, `"broker": "E*TRADE"` |
| AMAT shares, grants, vests, sales, tax | UBS | `rsu`, `"broker": "UBS"` |
| Tax track, price at grant, tax withheld at sale | IBI Capital (`mycapital.ibi.co.il`), the trustee of both plans | inside the same `rsu` item |
| Cash or other holdings at E*TRADE or UBS | the same site | `brokerage`, without the employer stock |
| Investment account and its tax figures | IBI | `brokerage` |
| Pension, gemel and study funds | Mor, Meitav, Analyst, Migdal, Harel | `funds`, `providerTotals`, `loans` |

**How often:** pension, gemel, study funds and loans once a month, IBI once a month. **E*TRADE and UBS once.** After that pull the Hub does not need the broker: every day it computes shares × market price × USD/ILS, and a vest joins the held shares on its date in the schedule. An optional check twice a year catches what a fixed schedule cannot show: dividends paid as cash, new grants, share-plan (ESPP) purchases and unrecorded sales.

So the one-time pull has to be complete: every open grant with **all its future vest dates**, and `sharesWithheld` for past vests. When shares were withheld for tax at the last vests, the Hub assumes the same share of the next ones and marks them as projected. Send share-plan lots as grants with `"planType": "ESPP"`.

Each employer stock has one broker. A pull that names another one is refused, so a wrong site cannot replace the right count. If the stock really moved, add `"setBroker": true`. A stock stays marked as unverified until the first pull from its own broker is stored.

## Body of `POST /api/ingest`

Every section is optional. Send only what was pulled.

```json
{
  "schemaVersion": 1,
  "source": "muse",
  "site": "meitav",
  "pulledAt": "2027-01-03",
  "asOf": "2026-12-31",
  "dryRun": true,

  "funds": [{
    "provider": "Meitav", "externalRef": "1234", "name": "קרן השתלמות", "kind": "hishtalmut", "owner": "self",
    "balance": 100000.5, "currency": "ILS", "asOf": "2026-12-31",
    "track": "מניות", "feeFromBalancePct": 0.52, "feeFromDepositsPct": 0,
    "depositsYtd": 18000, "monthlyDeposit": 1500, "lastDepositOn": "2026-12-10",
    "expectedPensionMonthly": null, "expectedPensionAge": 67, "liquidFrom": "2027-05-01"
  }],

  "providerTotals": [{ "provider": "Meitav", "total": 100000.5, "asOf": "2026-12-31", "fundsComplete": true }],

  "loans": [{
    "externalRef": "meitav-loan-1", "name": "הלוואה מול השתלמות", "lender": "Meitav", "kind": "pension_loan",
    "balance": 50000, "ratePct": 5.5, "rateType": "prime-0.5", "monthlyPayment": 900,
    "startDate": "2025-01-09", "endDate": "2032-01-09", "asOf": "2026-12-31", "closed": false
  }],

  "rsu": [{
    "symbol": "ISRG", "broker": "E*TRADE", "vestedSharesHeld": 100, "unvestedShares": 50, "priceUsd": 430.1, "sellableFrom": "2027-01-26", "salesComplete": true, "note": "2 older grants are closed",
    "grants": [{
      "grantRef": "G-1", "grantDate": "2024-02-01", "sharesGranted": 100, "sharesVested": 25, "fmvAtGrantUsd": 380.2, "planType": "RSU", "taxTrack": "102 capital",
      "vests": [
        { "vestDate": "2026-02-01", "shares": 25, "vested": true, "fmvAtVestUsd": 500.1, "sharesWithheld": 0, "taxWithheldUsd": 0 },
        { "vestDate": "2027-02-01", "shares": 25, "vested": false }
      ]
    }],
    "sales": [{
      "saleRef": "S-1", "saleDate": "2026-11-10", "shares": 10, "priceUsd": 520, "grantRef": "G-1", "vestDate": "2026-02-01",
      "proceedsUsd": 5200, "feesUsd": 12, "taxWithheldIls": 4000, "ordinaryIncomeUsd": 3802, "capitalGainUsd": 1386, "realisedGainUsd": 1398
    }],
    "tax": [{ "year": 2026, "currency": "USD", "realisedGain": 1398, "realisedLoss": 0, "taxWithheld": 0, "dividends": 0, "dividendTax": 0 }]
  }],

  "brokerage": [{
    "provider": "IBI", "externalRef": "main", "currency": "ILS", "totalValue": 100000, "asOf": "2026-12-31",
    "positions": [
      { "symbol": "SMH", "name": "VanEck Semiconductor", "quantity": 10, "value": 17000, "currency": "ILS", "costBasis": 15000 },
      { "symbol": "CASH", "value": 83000, "currency": "ILS" }
    ],
    "note": "optional: shown under the account, for example a gap the site itself does not explain",
    "sales": [{ "saleDate": "2026-05-07", "symbol": "ABC", "quantity": 5, "proceeds": 1000, "realisedGain": 100, "currency": "USD", "note": "optional" }],
    "tax": [
      { "year": 2025, "currency": "ILS", "realisedGain": 0, "realisedLoss": 0, "taxWithheld": 0, "dividends": 0, "dividendTax": 0, "interest": 0, "lossCarriedForward": 0, "form867Received": true },
      { "year": 2026, "currency": "ILS", "realisedGain": 0, "realisedLoss": 0, "taxWithheld": 0, "dividends": 0, "dividendTax": 0, "interest": 0, "lossCarriedForward": 0, "form867Received": false }
    ]
  }],

  "deadlines": [{ "key": "w8ben-2026", "title": "חידוש W-8BEN", "dueDate": "2026-12-31", "note": "UBS" }],

  "home": {
    "facts": { "registeredSqm": 100, "municipalSqm": 110, "rooms": 5, "condition": "renovated" },
    "comparables": [{ "label": "Street 1, sold", "url": "https://example.com", "kind": "deal", "sizeSqm": 100, "price": 3000000, "date": "2026-06-01", "checked": true }]
  }
}
```

### Required fields and allowed values

| Section | Required | Allowed values |
|---|---|---|
| `funds` | `provider`, `externalRef`, `kind`, `balance` | `kind`: `pension`, `gemel`, `hishtalmut`, `gemel_invest`, `savings_policy`, `other`. `owner`: `self`, `spouse`, `child:<name>` (a child's fund is tracked but not added to net worth) |
| `providerTotals` | `provider`, `total` | `fundsComplete: true` only when `funds` lists every fund of that provider. Funds left out are then set to 0, provided the list adds up to the total within 1% |
| `loans` | `externalRef`, `name`, `kind` | `kind`: `pension_loan`, `car`, `bank`, `other`. `closed: true` ends a loan. The mortgage comes from RiseUp |
| `rsu` | `symbol`, `broker`, `vestedSharesHeld`; per grant `grantRef`; per vest `vestDate`, `shares`; per sale `saleRef`, `saleDate`, `shares` | `vestedSharesHeld` excludes unvested and sold shares. `unvestedShares: 0` means nothing is left to vest; leave it out when the site does not say. `sharesVested` per grant is enough when the site does not list past vest dates. `sellableFrom` is the first day a closed trading window reopens. `salesComplete: true` replaces every stored sale with this list. `ordinaryIncomeUsd` and `capitalGainUsd` are the section 102 split on the trustee's sale confirmation, and `realisedGainUsd` is the gain the broker shows. `note` is shown next to the stock. `tax` has the same fields as under `brokerage` |
| `brokerage` | `provider`; per position `symbol`, `value`; per tax row `year` | `currency`: `ILS`, `USD`. `realisedLoss` is a positive number. `sales` replaces every stored sale of the years it contains, so send a year whole. Each tax row and each sale accepts a `note`; use it for figures that contradict each other instead of choosing one. Cash in two currencies is two `CASH` rows |
| `deadlines` | `key`, `title`, `dueDate` | |
| `home.comparables` | `label`, `kind`, and `perSqm` or `price` with `sizeSqm`. An asking price may come without a size | `kind`: `deal`, `area` (the same street), `city` (wider average), `asking`. Only `deal` and `area` set the range. `checked: true` only if the page itself was read |

Fund balances are **gross**: report a loan against a fund under `loans`, and do not subtract it from the balance.

### Reply

`200` when everything was stored, `207` when some items failed, `400` when nothing was read, `401` for a wrong code.

```json
{ "ok": true, "dryRun": true, "schemaVersion": 1,
  "results": [{ "section": "funds", "item": "Meitav 1234", "status": "saved", "accountId": 6, "missing": ["track"], "warnings": [] }] }
```

## Body of `POST /api/ingest/documents`

```json
{ "filename": "meitav-2026-12.pdf", "mime": "application/pdf", "dataBase64": "…", "category": "pension_report",
  "provider": "Meitav", "taxYear": 2026, "docDate": "2026-12-31", "notes": "" }
```

`category`: `pension_report`, `rsu_statement`, `broker_statement`, `tax_form`, `loan`, `home`, `other`. `mime`: PDF, JPEG, PNG, WebP, CSV, plain text, XLS or XLSX. The same file sent twice is kept once. Files are encrypted before they are stored and are not sent to any other service.

## Reading the consolidated dataset

`GET /api/bridge/household` with a code of type "סוכן ההשקעות" returns net worth (gross, liabilities, net, range), pension balances, liabilities, employer stock with its vesting calendar and tax lots, brokerage positions, yearly tax figures, deadlines and investable amounts. Unknown figures are `null`, and `verified: false` marks a share count that is still the user's estimate.
