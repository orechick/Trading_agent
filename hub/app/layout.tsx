import type { Metadata } from "next";
import { Heebo } from "next/font/google";
import { Suspense } from "react";
import { Progress } from "@/components/Progress";
import { Shell } from "@/components/Nav";
import { DataWatch } from "@/components/DataWatch";
import { dataVersion } from "@/lib/queries";
import "./globals.css";

const heebo = Heebo({ subsets: ["hebrew", "latin"], variable: "--font-heebo" });

export const metadata: Metadata = { title: "Financial Hub", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const version = await dataVersion().catch(() => "");
  return (
    <html lang="he" dir="rtl" className={heebo.variable}>
      <body className="font-sans">
        <Suspense><Progress /></Suspense>
        <DataWatch version={version} />
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
