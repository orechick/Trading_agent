"use client";

import { useState } from "react";
import { Modal } from "./SymbolSheet";

const STEPS = {
  he: [["1. מצא", "Optimize: קבע בסליידרים סיכון, חלוקה בין ארה״ב, ישראל והעולם, ועד איזו שנה המערכת לומדת. ״Best of all״ בודק הכול."], ["2. בחר", "פתח את מקום 1, או לחץ Track על 2 ו־3 כדי לשמור גם אותם."], ["3. נתח", "בתוך התיק: Analysis לפיזור וסיכון, Accounts לדוחות, News לכתבות."], ["4. ערוך", "Edit משנה משקלים. תיק של המערכת נשאר, ואתה מקבל עותק משלך."], ["5. בדוק", "Backtest: האסטרטגיה נבחרת רק לפי העבר, ואז רואים מה היא עשתה בממוצע משבוע ועד 5 שנים אחרי."], ["6. עקוב", "Choose this מסמן את התיק שלך. ״Since saved״ הוא הביצוע האמיתי מאז השמירה."], ["7. השווה", "Ideas: תמהילים מבחוץ מדורגים מאז תחילת 2024 מול SPY, ו־Track מעביר אחד למעקב. ב־Analysts רושמים המלצה ורואים כמה פעמים כל אנליסט ניצח את SPY."], ["כל יום", "אחרי סגירת המסחר בארה״ב נוסף תיק חדש, ולידו גרסה אחרי קריאת חדשות ודוחות אם יש סיבה לשנות. תיקים חלשים עוברים ל־Archive, ומשם אפשר להחזיר."]],
  en: [["1. Find", "Optimize: use the sliders for risk, the US, Israel and world split, and the year the system learns until. “Best of all” tries everything."], ["2. Pick", "Open #1, or press Track on #2 and #3 to keep them too."], ["3. Understand", "Inside a portfolio: Analysis for spread and risk, Accounts for reports, News for articles."], ["4. Edit", "Edit changes weights. The system’s portfolio stays; you get your own copy."], ["5. Check", "Backtest: the strategy is chosen on the past only, then you see its average result from a week to 5 years later."], ["6. Track", "Choose this marks yours. “Since saved” is the real result from that day on."], ["7. Compare", "Ideas: outside mixes ranked since the start of 2024 against SPY; Track adopts one. Under Analysts, log a recommendation and see how often each analyst beat SPY."], ["Every day", "A new portfolio arrives after the US close, with a second version when news or reports justify a change. Weak ones move to the Archive, where you can restore them."]],
} as const;

export default function Guide({ onClose }: { onClose: () => void }) {
  const [lang, setLang] = useState<"he" | "en">("he");
  return <Modal title={<span className="flex gap-3 items-center">{lang === "he" ? "איך זה עובד" : "How it works"}<button className="text-xs font-normal underline" style={{ color: "var(--accent-light)" }} onClick={() => setLang(lang === "he" ? "en" : "he")}>{lang === "he" ? "English" : "עברית"}</button></span>} onClose={onClose}>
    <ol dir={lang === "he" ? "rtl" : "ltr"} className="space-y-3" data-testid="guide">{STEPS[lang].map(([t, x]) => <li key={t} className="text-sm"><b>{t}</b><p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{x}</p></li>)}</ol>
  </Modal>;
}
