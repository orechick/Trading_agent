import { NextResponse } from "next/server";

const SOURCES = [(s: string) => `https://assets.parqet.com/logos/symbol/${s}?format=png`, (s: string) => `https://financialmodelingprep.com/image-stock/${s}.png`];
const DAY = 86400, MAX = 300_000;

/** Company logos, fetched here so that the icon site never sees who is looking at which stock. */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = decodeURIComponent((await params).symbol).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(symbol)) return new NextResponse(null, { status: 400 });
  let missing = 0;
  for (const url of SOURCES) {
    try {
      const r = await fetch(url(symbol), { signal: AbortSignal.timeout(6000), next: { revalidate: 30 * DAY } });
      const type = (r.headers.get("content-type") ?? "").split(";")[0];
      if (!r.ok || !/^image\/(png|jpeg|webp|svg\+xml)$/.test(type)) { missing++; continue; }
      const body = await r.arrayBuffer();
      if (!body.byteLength || body.byteLength > MAX) { missing++; continue; }
      // the policy stops an SVG from running anything if someone opens it as a page
      return new NextResponse(body, { headers: { "Content-Type": type, "Cache-Control": `private, max-age=${30 * DAY}`, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
    } catch { /* next source */ }
  }
  // remember a real "no logo" for a day, but a network failure only briefly
  return new NextResponse(null, { status: 404, headers: { "Cache-Control": `private, max-age=${missing === SOURCES.length ? DAY : 60}` } });
}
