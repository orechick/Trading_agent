import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Portfolio Command Center",
  description: "Automated portfolio management with IBKR integration",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased noise-bg">
        <nav className="glass-nav sticky top-0 z-50">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg flex items-center justify-center"
                style={{ background: "linear-gradient(135deg, var(--accent), #6366f1)" }}>
                <span className="text-white text-sm font-bold">P</span>
              </div>
              <div>
                <span className="text-base font-bold tracking-tight gradient-text">
                  Portfolio Command Center
                </span>
              </div>
              <span className="badge-green text-[10px] ml-1">LIVE</span>
            </div>
            <div className="flex items-center gap-5 text-xs" style={{ color: "var(--text-muted)" }}>
              <div className="hidden sm:flex items-center gap-2">
                <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                <span>IBKR Connected</span>
              </div>
              <div className="mono text-[11px]">
                <span style={{ color: "var(--text-secondary)" }}>NLV </span>
                <span className="font-semibold" style={{ color: "var(--text)" }}>$4,099</span>
              </div>
              <div className="mono text-[11px] hidden sm:block">
                <span style={{ color: "var(--text-secondary)" }}>USD/ILS </span>
                <span className="font-semibold" style={{ color: "var(--text)" }}>3.3254</span>
              </div>
            </div>
          </div>
        </nav>
        <main className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 py-6">{children}</main>
      </body>
    </html>
  );
}
