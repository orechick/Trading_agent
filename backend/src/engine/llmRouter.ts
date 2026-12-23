/**
 * Routes each LLM task by complexity: cheap high-volume work (classifying hundreds of
 * headlines) goes to Gemini; reasoning-heavy work (critiquing a portfolio, proposing
 * strategies) goes to Claude. Either falls back to the other when a key is missing.
 */
import Anthropic from "@anthropic-ai/sdk";

export type Tier = "bulk" | "complex";
export type Provider = "claude" | "gemini";
export interface LlmResult { text: string; provider: Provider; model: string; tokens: number }
export class LlmUnavailable extends Error {}

const GEMINI_MODEL = () => process.env.GEMINI_MODEL || "gemini-flash-latest";
const CLAUDE_MODEL = () => process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

export const hasProvider = (p: Provider) => !!(p === "claude" ? process.env.ANTHROPIC_API_KEY : process.env.GOOGLE_AI_API_KEY);
export const routeFor = (tier: Tier): Provider[] =>
  (tier === "bulk" ? (["gemini", "claude"] as Provider[]) : (["claude", "gemini"] as Provider[])).filter(hasProvider);

const usage = { calls: { claude: 0, gemini: 0 } as Record<Provider, number>, tokens: { claude: 0, gemini: 0 } as Record<Provider, number>, lastError: null as string | null };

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

async function callClaude(prompt: string, system: string | undefined, maxTokens: number): Promise<LlmResult> {
  const model = CLAUDE_MODEL();
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 240000 });
  // the model thinks before it answers and that counts toward the limit, so leave room for both
  const msg = await client.messages.create({ model, max_tokens: Math.max(maxTokens + 10000, 16000), ...(system ? { system } : {}), messages: [{ role: "user", content: prompt }] });
  const text = msg.content.map((b: any) => (b.type === "text" ? b.text : "")).join("");
  const stop = String(msg.stop_reason);
  if (stop === "refusal" || stop === "max_tokens") throw new Error(`Claude stopped early (${stop})`);
  if (!text) throw new Error("Claude returned no text");
  return { text, provider: "claude", model, tokens: (msg.usage?.input_tokens ?? 0) + (msg.usage?.output_tokens ?? 0) };
}

export async function callProvider(provider: Provider, prompt: string, opts: { system?: string; json?: boolean; maxTokens?: number; fast?: boolean } = {}): Promise<LlmResult> {
  if (!hasProvider(provider)) throw new LlmUnavailable(`${provider} is not configured`);
  const max = opts.maxTokens ?? 4096;
  const system = opts.json && provider === "claude" ? `${opts.system ?? ""}\nRespond with valid JSON only, no prose and no code fences.`.trim() : opts.system;
  const r = provider === "claude" ? await callClaude(prompt, system, max) : await callGemini(prompt, system, !!opts.json, max, !!opts.fast);
  usage.calls[provider]++; usage.tokens[provider] += r.tokens;
  return r;
}

export async function callLLM(tier: Tier, prompt: string, opts: { system?: string; json?: boolean; maxTokens?: number; fast?: boolean } = {}): Promise<LlmResult> {
  const route = routeFor(tier);
  if (!route.length) throw new LlmUnavailable("No LLM provider is configured (set GOOGLE_AI_API_KEY and/or ANTHROPIC_API_KEY).");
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
    providers: { claude: { configured: hasProvider("claude"), model: CLAUDE_MODEL() }, gemini: { configured: hasProvider("gemini"), model: GEMINI_MODEL() } },
    routing: { bulk: routeFor("bulk"), complex: routeFor("complex") },
    committee: (["claude", "gemini"] as Provider[]).filter(hasProvider),
    usage,
  };
}
