import { afterEach, expect, it } from "vitest";
import { callLLM } from "../src/engine/llmRouter.js";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; delete process.env.GOOGLE_AI_API_KEY; });

it("goes to the lighter model after one timeout and leaves the slow one alone for a while", async () => {
  process.env.GOOGLE_AI_API_KEY = "test"; const asked: string[] = [];
  globalThis.fetch = (async (u: any) => {
    const model = String(u).match(/models\/(.+):/)![1]; asked.push(model);
    if (!model.includes("lite")) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), { status: 200 });
  }) as any;
  expect((await callLLM("complex", "x")).text).toBe("ok"); expect((await callLLM("complex", "x")).text).toBe("ok");
  expect(asked).toEqual(["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-flash-lite-latest"]);
});
