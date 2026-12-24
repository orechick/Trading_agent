import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export const metadata: Metadata = {
  title: "AutoTrader — Automated Portfolio Management",
  description: "Multi-market portfolio management with algo strategies and IBKR integration",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body className="min-h-screen antialiased" style={{ background: "var(--bg)" }}>
        {children}
      </body>
    </html>
  );
}
