"use client";

import { Modal } from "./SymbolSheet";

const STEPS = [
  ["1. Build", "Set your limits and press Run backtest. The strategy is chosen on the past only, and you see how it did afterwards."],
  ["2. Track", "Press Track this portfolio on any result. Nothing is saved before that."],
  ["3. Follow", "“Since saved” is the real result from that day on. Open a portfolio to see which holdings helped or hurt."],
  ["4. Understand", "Inside a portfolio: Analysis for spread and risk, Accounts for reports, News for articles."],
  ["5. Change", "Edit changes weights. The system’s portfolio stays; you get your own copy. Choose this marks the one you hold."],
  ["6. Compare", "Ideas ranks outside mixes against SPY since the start of 2024, and shows how often each analyst was right."],
  ["Every day", "A new portfolio arrives after the US close, with a second version when news or reports justify a change. Weak ones move to the Archive, where you can restore them."],
];
export default function Guide({ onClose }: { onClose: () => void }) {
  return <Modal title="How it works" onClose={onClose}><ol className="space-y-3" data-testid="guide">{STEPS.map(([t, x]) => <li key={t} className="text-sm"><b>{t}</b><p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{x}</p></li>)}</ol></Modal>;
}
