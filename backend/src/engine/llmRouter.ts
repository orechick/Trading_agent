/**
 * Every model call the server makes goes to Gemini: bulk work (classifying headlines) without a reasoning
 * pass, complex work (critiquing a portfolio, proposing strategies) with one. Claude is not called from
 * here. Its daily review is written by a Claude session and delivered over the bridge (reviews.ts).
 */
export type Tier = "bulk" | "complex";
export type Provider = "claude" | "gemini";
export interface LlmResult { text: string; provider: Provider; model: string; tokens: number }
export class LlmUnavailable extends Error {}

const GEMINI_MODEL = () => process.env.GEMINI_MODEL || "gemini-flash-latest";

export const hasProvider = (p: Provider) => p === "gemini" && !!process.env.GOOGLE_AI_API_KEY;
export const routeFor = (_tier: Tier): Provider[] => (["gemini"] as Provider[]).filter(hasProvider);

const usage = { calls: { gemini: 0 } as Record<string, number>, tokens: { gemini: 0 } as Record<string, number>, lastError: null as string | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function geminiOnce(model: string, prompt: string, system: string | undefined, json: boolean, maxTokens: number, fast: boolean, timeoutMs: number): Promise<LlmResult> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GOOGLE_AI_API_KEY! },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: maxTokens, temperature: 0.2,
        ...(json ? { responseMimeType: "application/json" } : {}),
        ...(fast ? { thinkingConfig: { thinkingBudget: 0 } } : {}),   // classification does not need a reasoning pass
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body: any = await res.json();
  const text = (body?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
  if (!text) throw new Error(`Gemini returned no text (${body?.candidates?.[0]?.finishReason ?? "unknown"})`);
  return { text, provider: "gemini", model, tokens: body?.usageMetadata?.totalTokenCount ?? 0 };
}

/** Models that were too slow or overloaded a moment ago, and until when to leave them alone. */
const resting = new Map<string, number>();
/** Gemini's shared endpoint is often overloaded or slow. A short retry for errors; a timeout goes straight to the lighter model. */
async function callGemini(prompt: string, system: string | undefined, json: boolean, maxTokens: number, fast = false): Promise<LlmResult> {
  const models = [...new Set([GEMINI_MODEL(), process.env.GEMINI_FALLBACK_MODEL || "gemini-flash-lite-latest"])];
  let lastErr: unknown;
  const awake = models.filter((x) => (resting.get(x) ?? 0) < Date.now());
  for (const model of awake.length ? awake : models.slice(-1)) {
    let thinkingOff = fast;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await geminiOnce(model, prompt, system, json, maxTokens, thinkingOff, fast ? 45000 : 75000); }
      catch (e) {
        lastErr = e;
        const msg = String(e);
        if (/HTTP 400/.test(msg) && thinkingOff) { thinkingOff = false; continue; }   // model does not accept a thinking budget
        if (/timeout|aborted/i.test(msg)) { resting.set(model, Date.now() + 10 * 60000); break; }
        if (/HTTP (429|500|502|503|504)|fetch failed/i.test(msg)) { if (attempt === 2) resting.set(model, Date.now() + 5 * 60000); else await sleep(2000 * (attempt + 1) ** 2); continue; }
        break;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function callProvider(provider: Provider, prompt: string, opts: { system?: string; json?: boolean; maxTokens?: number; fast?: boolean } = {}): Promise<LlmResult> {
  if (!hasProvider(provider)) throw new LlmUnavailable(`${provider} is not configured`);
  const max = opts.maxTokens ?? 4096;
  const r = await callGemini(prompt, opts.system, !!opts.json, max, !!opts.fast);
  usage.calls[provider]++; usage.tokens[provider] += r.tokens;
  return r;
}

export async function callLLM(tier: Tier, prompt: string, opts: { system?: string; json?: boolean; maxTokens?: number; fast?: boolean } = {}): Promise<LlmResult> {
  const route = routeFor(tier);
  if (!route.length) throw new LlmUnavailable("No model is configured (set GOOGLE_AI_API_KEY).");
  let lastErr: unknown;
  for (const p of route) {
    try { return await callProvider(p, prompt, { fast: tier === "bulk", ...opts }); }
    catch (e) { lastErr = e; usage.lastError = `${p}: ${e instanceof Error ? e.message : String(e)}`; }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Tolerant JSON extraction: strips code fences and surrounding prose. */
export function parseJson<T = any>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  for (const [open, close] of [["{", "}"], ["[", "]"]] as const) {
    const a = cleaned.indexOf(open), b = cleaned.lastIndexOf(close);
    const firstOther = cleaned.search(open === "{" ? /\[/ : /\{/);
    if (a >= 0 && b > a && (firstOther < 0 || a < firstOther)) { try { return JSON.parse(cleaned.slice(a, b + 1)); } catch { /* try next */ } }
  }
  try { return JSON.parse(cleaned); } catch { return null; }
}

export function llmStatus() {
  return {
    providers: { gemini: { configured: hasProvider("gemini"), model: GEMINI_MODEL() } },
    routing: { bulk: routeFor("bulk"), complex: routeFor("complex") },
    committee: (["gemini"] as Provider[]).filter(hasProvider),
    usage,
  };
}
