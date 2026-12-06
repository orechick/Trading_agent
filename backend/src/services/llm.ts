export interface LLMAnalysis {
  id: string;
  provider: "claude" | "gemini";
  prompt: string;
  response: string;
  model: string;
  tokens: number;
  ts: number;
  sources?: { title: string; uri: string }[];
  searchQueries?: string[];
}

export interface MarketInsight {
  summary: string;
  keyPoints: string[];
  sentiment: "bullish" | "bearish" | "neutral";
  confidence: number;
  recommendations: string[];
  sources: string[];
}

const analysisHistory: LLMAnalysis[] = [];
const MAX_HISTORY = 100;

export async function analyzeWithClaude(prompt: string, context?: string): Promise<LLMAnalysis> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return mockAnalysis("claude", prompt, "Claude API key not configured. Set ANTHROPIC_API_KEY environment variable.");
  }

  try {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey });

    const systemPrompt = `You are an expert financial analyst and portfolio manager. Analyze market data, research, and portfolio allocations with precision. ${context ? `Context: ${context}` : ""}`;

    const message = await client.messages.create({
      model: process.env.CLAUDE_MODEL || "claude-sonnet-5-5",
      max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: "user", content: prompt }],
    });

    const text = message.content.map(b => b.type === "text" ? b.text : "").join("");
    const result: LLMAnalysis = {
      id: `claude_${Date.now()}`,
      provider: "claude",
      prompt,
      response: text,
      model: message.model,
      tokens: (message.usage?.input_tokens ?? 0) + (message.usage?.output_tokens ?? 0),
      ts: Date.now(),
    };
    analysisHistory.unshift(result);
    if (analysisHistory.length > MAX_HISTORY) analysisHistory.length = MAX_HISTORY;
    return result;
  } catch (err) {
    return mockAnalysis("claude", prompt, `Claude API error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function analyzeWithGemini(prompt: string, context?: string): Promise<LLMAnalysis> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    return mockAnalysis("gemini", prompt, "Google AI API key not configured. Set GOOGLE_AI_API_KEY environment variable.");
  }

  try {
    const fullPrompt = context ? `${context}\n\n${prompt}` : prompt;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: fullPrompt }] }],
        generationConfig: { maxOutputTokens: 2048, temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!res.ok) throw new Error(`Gemini API ${res.status}`);
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "No response";
    const tokens = json?.usageMetadata?.totalTokenCount ?? 0;

    const result: LLMAnalysis = {
      id: `gemini_${Date.now()}`,
      provider: "gemini",
      prompt,
      response: text,
      model: "gemini-2.0-flash",
      tokens,
      ts: Date.now(),
    };
    analysisHistory.unshift(result);
    if (analysisHistory.length > MAX_HISTORY) analysisHistory.length = MAX_HISTORY;
    return result;
  } catch (err) {
    return mockAnalysis("gemini", prompt, `Gemini API error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function analyzeWithGeminiGrounded(prompt: string, context?: string): Promise<LLMAnalysis> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    return mockAnalysis("gemini", prompt, "Google AI API key not configured. Set GOOGLE_AI_API_KEY environment variable.");
  }

  try {
    const fullPrompt = context ? `${context}\n\n${prompt}` : prompt;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: fullPrompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { maxOutputTokens: 2048, temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!res.ok) throw new Error(`Gemini API ${res.status}`);
    const json = await res.json();
    const candidate = json?.candidates?.[0];
    const text = candidate?.content?.parts?.map((p: any) => p?.text ?? "").join("") || "No response";
    const tokens = json?.usageMetadata?.totalTokenCount ?? 0;

    const meta = candidate?.groundingMetadata ?? {};
    const sources: { title: string; uri: string }[] = (meta.groundingChunks ?? [])
      .map((c: any) => c?.web)
      .filter(Boolean)
      .map((w: any) => ({ title: w.title ?? w.uri ?? "source", uri: w.uri ?? "" }));
    const searchQueries: string[] = meta.webSearchQueries ?? [];

    const result: LLMAnalysis = {
      id: `gemini_grounded_${Date.now()}`,
      provider: "gemini",
      prompt,
      response: text,
      model: "gemini-2.0-flash",
      tokens,
      ts: Date.now(),
      sources,
      searchQueries,
    };
    analysisHistory.unshift(result);
    if (analysisHistory.length > MAX_HISTORY) analysisHistory.length = MAX_HISTORY;
    return result;
  } catch (err) {
    return mockAnalysis("gemini", prompt, `Gemini grounded API error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function generateMarketInsight(portfolioSummary: string, indicators: string, news: string): Promise<MarketInsight> {
  const prompt = `Analyze the current market conditions and provide investment insights.

Portfolio: ${portfolioSummary}
Indicators: ${indicators}
Recent News: ${news}

Provide: 1) Brief summary 2) Key points (max 5) 3) Overall sentiment 4) Confidence (0-1) 5) Actionable recommendations`;

  const analysis = await analyzeWithClaude(prompt, "Generate a structured market insight for portfolio management.");

  return parseInsight(analysis.response);
}

function parseInsight(text: string): MarketInsight {
  const lines = text.split("\n").filter(l => l.trim());
  const keyPoints: string[] = [];
  const recommendations: string[] = [];
  let summary = "";
  let sentiment: MarketInsight["sentiment"] = "neutral";
  let confidence = 0.5;

  let section = "";
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (lower.includes("summary") || lower.includes("overview")) { section = "summary"; continue; }
    if (lower.includes("key point") || lower.includes("key finding")) { section = "points"; continue; }
    if (lower.includes("sentiment")) { section = "sentiment"; continue; }
    if (lower.includes("recommendation") || lower.includes("action")) { section = "recs"; continue; }
    if (lower.includes("confidence")) {
      const match = line.match(/(0\.\d+|\d+%)/);
      if (match) confidence = match[0].includes("%") ? parseFloat(match[0]) / 100 : parseFloat(match[0]);
      continue;
    }

    const clean = line.replace(/^[-*•\d.)\s]+/, "").trim();
    if (!clean) continue;

    if (section === "summary") summary += (summary ? " " : "") + clean;
    else if (section === "points" && keyPoints.length < 5) keyPoints.push(clean);
    else if (section === "recs" && recommendations.length < 5) recommendations.push(clean);
    else if (section === "sentiment") {
      if (lower.includes("bullish")) sentiment = "bullish";
      else if (lower.includes("bearish")) sentiment = "bearish";
    }
  }

  if (!summary) summary = text.slice(0, 200);
  if (keyPoints.length === 0) keyPoints.push("Market analysis pending detailed data");

  return { summary, keyPoints, sentiment, confidence, recommendations, sources: ["Claude AI Analysis"] };
}

function mockAnalysis(provider: "claude" | "gemini", prompt: string, message: string): LLMAnalysis {
  return {
    id: `${provider}_mock_${Date.now()}`,
    provider,
    prompt,
    response: message,
    model: provider === "claude" ? "mock" : "mock",
    tokens: 0,
    ts: Date.now(),
  };
}

export function getAnalysisHistory(limit = 20): LLMAnalysis[] {
  return analysisHistory.slice(0, limit);
}
