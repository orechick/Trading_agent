export interface OcrResult {
  vendor: string | null;
  amount: number | null;
  date: string | null;
  doc_number: string | null;
  doc_type: "receipt" | "invoice" | "vehicle" | "other" | null;
}

export const ocrConfigured = () => Boolean(process.env.GOOGLE_AI_API_KEY);

const PROMPT = `You read Israeli receipts, tax invoices and vehicle documents (Hebrew or English).
Return JSON only with these keys:
vendor (business name as printed, string or null),
amount (final total paid including VAT, number or null),
date (document date as YYYY-MM-DD or null),
doc_number (invoice/receipt number, string or null),
doc_type (one of "receipt", "invoice", "vehicle", "other").
Use null when a value is not clearly printed. Never guess.`;

/** Extracts the key fields of a receipt / invoice with Gemini. Returns null when OCR is unavailable or fails. */
export async function extractDocument(data: Buffer, mime: string): Promise<OcrResult | null> {
  const key = process.env.GOOGLE_AI_API_KEY;
  if (!key || !(mime.startsWith("image/") || mime === "application/pdf")) return null;
  const model = process.env.GEMINI_MODEL || "gemini-flash-latest";
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mime, data: data.toString("base64") } }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    });
    if (!res.ok) {
      console.error("[hub] OCR failed:", res.status, (await res.text()).slice(0, 200));
      return null;
    }
    const json = await res.json();
    const text: string | undefined = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const amount = Number(parsed.amount);
    const date = typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : null;
    const type = ["receipt", "invoice", "vehicle", "other"].includes(String(parsed.doc_type))
      ? (parsed.doc_type as OcrResult["doc_type"])
      : null;
    return {
      vendor: typeof parsed.vendor === "string" ? parsed.vendor.slice(0, 200) : null,
      amount: Number.isFinite(amount) && amount > 0 ? amount : null,
      date,
      doc_number: parsed.doc_number == null ? null : String(parsed.doc_number).slice(0, 80),
      doc_type: type,
    };
  } catch (e) {
    console.error("[hub] OCR error:", e);
    return null;
  }
}
