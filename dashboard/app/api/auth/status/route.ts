import { NextResponse } from "next/server";
import { authEnabled } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ loginEnabled: authEnabled(), backendKey: !!process.env.BACKEND_API_TOKEN });
}
