import { afterEach, expect, it } from "vitest";
import { requireBridgeToken } from "../src/auth.js";

const call = (headers: Record<string, string>) => {
  const out = { status: 200, passed: false };
  const res: any = { status: (s: number) => { out.status = s; return res; }, json: () => res };
  requireBridgeToken({ get: (k: string) => headers[k.toLowerCase()] } as any, res, () => { out.passed = true; });
  return out;
};
afterEach(() => { delete process.env.BRIDGE_TOKEN; });

it("is closed without a token on the server, and to anyone without the right one", () => {
  expect(call({ "x-hub-token": "" })).toEqual({ status: 503, passed: false });
  process.env.BRIDGE_TOKEN = "right";
  expect(call({})).toEqual({ status: 401, passed: false });
  expect(call({ "x-hub-token": "wrong" })).toEqual({ status: 401, passed: false });
  expect(call({ "x-hub-token": "right" }).passed).toBe(true);
  expect(call({ authorization: "Bearer right" }).passed).toBe(true);
});
