"use client";

import { Modal } from "./SymbolSheet";

const STEPS = [
  ["1. Home", "The followed portfolio on paper money, what happened last night, and every portfolio you track against SPY."],
  ["2. Every night", "After the US close the system searches for the best strategy. It changes your portfolio only when the new one is better with at least 90% confidence, because every change costs trading fees and tax. Then the news and reports are reviewed."],
  ["3. Build", "Set your limits and press Run backtest. The strategy is chosen on the past only, and you see how it did afterwards. Press Track to keep a result."],
  ["4. Ahead or behind SPY", "Every portfolio says so. “Since saved” is the real result; the yearly figure replays today’s weights on the past, so it flatters."],
  ["5. What to buy", "Turns a portfolio into whole shares for your dollars and shekels. You place the orders yourself."],
  ["6. Wealth", "Your company shares, IBI account, pension, home and loans in one picture. It shows which shares to sell first and the tax, and the nightly picks avoid a company you already own too much of."],
  ["7. Alerts", "Sharp drops, new reports, results coming up and portfolios that fall behind. Turn on notifications in Settings to get them while the app is closed."],
  ["8. Ideas and Market", "Ideas ranks outside mixes and analysts against SPY. Market has every stock, with news on what you hold. Press ⌘K or Ctrl+K to search."],
];
export default function Guide({ onClose }: { onClose: () => void }) {
  return <Modal title="How it works" onClose={onClose}><ol className="space-y-3" data-testid="guide">{STEPS.map(([t, x]) => <li key={t} className="text-sm"><b>{t}</b><p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>{x}</p></li>)}</ol></Modal>;
}
