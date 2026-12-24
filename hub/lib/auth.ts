export const SESSION_COOKIE = "hub_session";
export const SESSION_DAYS = 14;

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

/** Signs with the password and SESSION_SECRET together, so changing either one signs everyone out. */
async function sign(text: string): Promise<string | null> {
  const password = process.env.HUB_PASSWORD;
  if (!password) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(`${process.env.SESSION_SECRET ?? ""}:${password}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

export const authConfigured = () => Boolean(process.env.HUB_PASSWORD);

/** A cookie value that stops working by itself: "<expiry>.<signature>". */
export async function newSession(): Promise<string | null> {
  const until = String(Date.now() + SESSION_DAYS * 86_400_000);
  const mac = await sign(`session:${until}`);
  return mac && `${until}.${mac}`;
}

export async function validSession(cookie: string | undefined): Promise<boolean> {
  const [until, mac] = (cookie ?? "").split(".");
  if (!mac || !/^\d{13}$/.test(until) || Number(until) < Date.now()) return false;
  const expected = await sign(`session:${until}`);
  return expected !== null && safeEqual(mac, expected);
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
