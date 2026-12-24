import { q1 } from "@/lib/db";
import { audit, open } from "@/lib/vault";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseInt((await params).id, 10);
  if (!Number.isInteger(id)) return new Response("not found", { status: 404 });
  const doc = await q1<{ filename: string; mime: string; data: Buffer; encrypted: boolean }>("SELECT filename, mime, data, encrypted FROM documents WHERE id = $1", [id]);
  if (!doc) return new Response("not found", { status: 404 });
  const file = open(doc.data, doc.encrypted);
  await audit("משתמש", "view", id, doc.filename);
  const inline = doc.mime.startsWith("image/") || doc.mime === "application/pdf" || doc.mime === "text/plain";
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": inline ? (doc.mime === "text/plain" ? "text/plain; charset=utf-8" : doc.mime) : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}
