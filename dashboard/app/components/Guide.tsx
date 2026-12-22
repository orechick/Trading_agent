"use client";

import { useState } from "react";
import { Modal } from "./SymbolSheet";

const STEPS = {
  he: [["1. מצא", "Optimize: קבע סיכון, אופק והון, ולחץ. ״Best of all״ בודק הכול, או בחר שיטה אחת."], ["2. בחר", "פתח את מקום 1, או לחץ Track על 2 ו־3 כדי לשמור גם אותם."], ["3. נתח", "בתוך התיק: Analysis לפיזור וסיכון, Accounts לדוחות, News לכתבות."], ["4. ערוך", "Edit משנה משקלים. תיק של המערכת נשאר, ואתה מקבל עותק משלך."], ["5. עקוב", "Choose this מסמן את התיק שלך. ״Since saved״ הוא הביצוע האמיתי מאז השמירה."], ["כל יום", "אחרי סגירת המסחר בארה״ב נוסף תיק חדש. תיקים חלשים עוברים ל־Archive, ומשם אפשר להחזיר."]],
  en: [["1. Find", "Optimize: set risk, horizon and money, then press the button. “Best of all” tries everything, or pick one method."], ["2. Pick", "Open #1, or press Track on #2 and #3 to keep them too."], ["3. Understand", "Inside a portfolio: Analysis for spread and risk, Accounts for reports, News for articles."], ["4. Edit", "Edit changes weights. The system’s portfolio stays; you get your own copy."], ["5. Track", "Choose this marks yours. “Since saved” is the real result from that day on."], ["Every day", "A new portfolio arrives after the US close. Weak ones move to the Archive, where you can restore them."]],
} as const;

export default function Guide({ onClose }: { onClose: () => void }) {
  const [lang, setLang] = useState<"he" | "en">("he");
  return <Modal title={<span className="flex gap-3 items-center">{lang === "he" ? "איך זה עובד" : "How it works"}<button className="text-xs font-normal underline" style={{ color: "var(--accent-light)" }} onClick={() => setLang(lang === "he" ? "en" : "he")}>{lang === "he" ? "English" : "עברית"}</button></span>} onClose={onClose}>
    <ol dir={lang === "he" ? "rtl" : "ltr"} className="space-y-3" data-testid="guide">{STEPS[lang].map(([t, x]) => <li key={t} className="text-sm"><b>{t}</b><p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{x}</p></li>)}</ol>
  </Modal>;
}
