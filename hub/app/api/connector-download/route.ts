import { readFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";

export const dynamic = "force-dynamic";

const FILES = ["collector.mjs", "dom.mjs", "panel.mjs", "parse.mjs", "schedule.mjs", "vault.mjs", "package.json", "package-lock.json", "README.md", "start.command", "start.bat"];

/** The connector for the user's own computer, already pointed at this Hub. It holds no code or password. */
export async function GET(req: Request) {
  const zip = new JSZip();
  const dir = zip.folder("financial-hub-connector")!;
  for (const name of FILES) dir.file(name, await readFile(join(process.cwd(), "connector", name)), { unixPermissions: name === "start.command" ? 0o755 : 0o644 });
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  dir.file("hub.json", JSON.stringify({ hub: `${proto}://${req.headers.get("host")}` }));
  const data = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", platform: "UNIX" });
  return new Response(data as BodyInit, { headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="financial-hub-connector.zip"', "Cache-Control": "no-store" } });
}
