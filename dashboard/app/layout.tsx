import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { THEME_SCRIPT } from "@/lib/device";
import "./globals.css";

export const metadata: Metadata = {
  title: "AutoTrader",
  description: "Portfolios that are built, tested and followed for you",
  icons: { icon: "/icon-192.png", apple: "/apple-icon.png" },
  appleWebApp: { capable: true, title: "AutoTrader", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f6f6f8" }, { media: "(prefers-color-scheme: dark)", color: "#0a0a0d" }] };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
