"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/", "סקירה"],
  ["/cashflow", "תזרים חודשי"],
  ["/budgets", "תקציב והתראות"],
  ["/annual", "תזרים שנתי ותכנון"],
  ["/projects", "פרויקטים"],
  ["/investments", "השקעות"],
  ["/business", "העסק של איילת"],
  ["/documents", "מסמכים"],
  ["/savings", "חיסכון"],
  ["/advisor", "יועץ השקעות"],
  ["/settings", "הגדרות"],
] as const;

export function Nav() {
  const path = usePathname();
  if (path === "/login") return null;
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-4">
        <Link href="/" className="shrink-0 py-3 text-base font-bold text-brand">Financial Hub</Link>
        <nav className="flex gap-1 overflow-x-auto py-2">
          {LINKS.map(([href, label]) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${active ? "bg-brand-soft font-semibold text-brand-dark" : "text-muted hover:bg-paper hover:text-ink"}`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
