"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ICONS = {
  home: "M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z",
  cash: "M7 4v14m0 0-3-3m3 3 3-3M17 20V6m0 0-3 3m3-3 3 3",
  plan: "M5 6h14v14H5zM5 10.5h14M9 3.5V7m6-3.5V7",
  invest: "M4 19h16M6.5 15.5l4-4.5 3 3 5-6.5",
  business: "M4 8.5h16V19H4zM9 8.5V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2.5M4 13h16",
  settings: "M5 7h8m4 0h2M5 12h2m4 0h8M5 17h8m4 0h2M15 5v4M9 10v4m6 1v4",
} as const;

interface Section { label: string; icon: keyof typeof ICONS; pages: [href: string, label: string][] }

const SECTIONS: Section[] = [
  { label: "סקירה", icon: "home", pages: [["/", "סקירה"], ["/alerts", "דורש טיפול"], ["/snapshot", "תמונה חודשית"]] },
  { label: "תזרים", icon: "cash", pages: [["/cashflow", "חודשי"], ["/budgets", "תקציב"], ["/savings", "חיסכון"]] },
  { label: "תכנון", icon: "plan", pages: [["/annual", "שנתי"], ["/projects", "פרויקטים"], ["/retirement", "פרישה"]] },
  { label: "השקעות", icon: "invest", pages: [["/investments", "נכסים"], ["/debts", "חובות"], ["/shares", "מניות"], ["/home", "הדירה"], ["/fees", "דמי ניהול"], ["/tax", "מס"], ["/advisor", "יועץ"]] },
  { label: "עסק", icon: "business", pages: [["/business", "העסק של איילת"], ["/documents", "מסמכים"]] },
];
const SETTINGS: Section = { label: "הגדרות", icon: "settings", pages: [["/settings", "הגדרות"], ["/connections", "חיבור חשבונות"], ["/vault", "כספת"]] };

const matches = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
const isActive = (path: string, s: Section) => s.pages.some(([href]) => matches(path, href));

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

/** App frame: a side menu on wide screens, a bottom bar on phones, and tabs inside each section. */
export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  if (path === "/login") return <main className="px-4">{children}</main>;
  const section = [...SECTIONS, SETTINGS].find((s) => isActive(path, s));

  const sideLink = (s: Section) => {
    const active = s === section;
    return (
      <Link
        key={s.label}
        href={s.pages[0][0]}
        aria-current={active ? "page" : undefined}
        className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${active ? "bg-white/10 font-semibold text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}
      >
        <Icon name={s.icon} />
        {s.label}
      </Link>
    );
  };

  return (
    <div className="lg:ps-56 print:!ps-0">
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-56 flex-col bg-navy px-3 py-5 lg:flex print:!hidden">
        <Link href="/" className="mb-6 px-3 text-lg font-bold text-white">Financial Hub</Link>
        <nav aria-label="ראשי" className="flex flex-1 flex-col gap-1">{SECTIONS.map(sideLink)}</nav>
        {sideLink(SETTINGS)}
      </aside>

      <header className="sticky top-0 z-20 flex h-12 items-center justify-between bg-navy px-4 text-white lg:hidden print:hidden">
        <Link href="/" className="font-bold">Financial Hub</Link>
        <Link href="/settings" aria-label="הגדרות" className="-me-2 p-2 text-slate-300"><Icon name="settings" /></Link>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-24 pt-5 lg:px-8 lg:pb-12 lg:pt-7">
        {section && section.pages.length > 1 ? (
          <nav aria-label={section.label} className="mb-5 flex gap-6 overflow-x-auto border-b border-line [scrollbar-width:none] print:hidden">
            {section.pages.map(([href, label]) => {
              const active = matches(path, href);
              return (
                <Link key={href} href={href} aria-current={active ? "page" : undefined} className={`shrink-0 whitespace-nowrap border-b-2 pb-2.5 text-sm ${active ? "border-brand font-semibold text-ink" : "border-transparent text-muted hover:text-ink"}`}>
                  {label}
                </Link>
              );
            })}
          </nav>
        ) : null}
        {children}
      </main>

      <nav aria-label="ראשי" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
        {SECTIONS.map((s) => {
          const active = s === section;
          return (
            <Link key={s.label} href={s.pages[0][0]} aria-current={active ? "page" : undefined} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${active ? "font-semibold text-brand" : "text-muted"}`}>
              <Icon name={s.icon} />
              {s.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
