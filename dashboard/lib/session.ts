/** Dashboard login. Enabled only when DASHBOARD_PASSWORD is set on the dashboard service. */
export const SESSION_COOKIE = "atp_session";
export const authEnabled = () => !!process.env.DASHBOARD_PASSWORD;

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** The cookie value is a hash of the password, so changing the password signs everyone out. */
export const sessionToken = () => sha256(`autotrader-session|${process.env.DASHBOARD_PASSWORD ?? ""}`);

export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function passwordMatches(given: string): Promise<boolean> {
  return sameString(await sha256(`pw|${given}`), await sha256(`pw|${process.env.DASHBOARD_PASSWORD ?? ""}`));
}
