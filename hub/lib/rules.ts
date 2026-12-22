/** SQL: does business rule `r` apply to transaction `t`? */
export const RULE_MATCH = `((r.field = 'category' AND t.category = r.pattern)
  OR (r.field = 'business_name' AND t.business_name ILIKE '%' || r.pattern || '%')
  OR (r.field = 'business_prefix' AND starts_with(lower(t.business_name), lower(r.pattern))))`;

/** SQL: the single rule that decides how much of expense `t` is recognised: a payee rule before a category rule. */
export const RULE_JOIN = `LEFT JOIN LATERAL (
  SELECT r.id, r.label, r.income_pct, r.vat_pct FROM business_rules r WHERE ${RULE_MATCH}
  ORDER BY (r.field = 'category'), length(r.pattern) DESC, r.id LIMIT 1) br ON true`;

/** Groups of payees a home business commonly shares with the household, offered on the business page. */
export const COMMON = [
  { label: "דלק", match: "^(סונול|פז |דלק |תחנת פז|דור אלון|רוזנפלד תחנות)", prefixes: ["סונול", "פז ", "דלק ", "תחנת פז", "דור אלון", "רוזנפלד תחנות"], income: 45, vat: 25 },
  { label: "ביטוח ורישוי רכב", match: "^(ישיר ביטוח חובה|ביטוח ישיר ביטוח רכב|איילון ביטוח רכב|משרד התחבורה)", prefixes: ["ישיר ביטוח חובה", "ביטוח ישיר ביטוח רכב", "איילון ביטוח רכב", "משרד התחבורה"], income: 45, vat: 0 },
  { label: "גז", match: "^(אינפומגז|מרכז הגז|סופרגז|אמישראגז|פזגז)", prefixes: ["אינפומגז", "מרכז הגז", "סופרגז", "אמישראגז", "פזגז"], income: 25, vat: 25 },
  { label: "אינטרנט וסלולר נוסף", match: "^\"?סלקום", prefixes: ["סלקום", "\"סלקום"], income: 50, vat: 25 },
];
