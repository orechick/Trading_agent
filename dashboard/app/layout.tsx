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
      <body className="min-h-screen antialiased">
        <nav className="border-b" style={{ borderColor: "var(--border)" }}>
          <div className="mx-auto max-w-7xl px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-lg font-bold tracking-tight" style={{ color: "var(--accent-light)" }}>
                Portfolio Command Center
              </span>
              <span className="badge-neutral text-xs">IBKR Connected</span>
            </div>
            <div className="flex items-center gap-4 text-xs" style={{ color: "var(--text-muted)" }}>
              <span>150K ILS | ~$46,779 USD</span>
              <span>USD/ILS 3.2066</span>
            </div>
          </div>
        </nav>
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
