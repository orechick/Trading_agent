import { q } from "@/lib/db";
import { encryptOld, vaultReady } from "@/lib/vault";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const state = async () => ({ keyConfigured: vaultReady(), files: await q("SELECT encrypted, count(*)::int AS files, coalesce(sum(size), 0)::bigint AS bytes FROM documents GROUP BY 1 ORDER BY 1") });

export async function GET() {
  return Response.json(await state());
}

/** Encrypts the next files that were stored before the vault had a key. Call until "left" is 0. */
export async function POST() {
  return Response.json({ ...(await encryptOld()), ...(await state()) });
}
