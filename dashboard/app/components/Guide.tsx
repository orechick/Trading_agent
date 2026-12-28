"use client";

import { Modal } from "./SymbolSheet";

const TABS = [
  ["Home", "How are my portfolios doing, and do I need to act?", "Answer what is under Needs you. Often there is nothing."],
  ["Build", "Which portfolio fits me?", "Set a plan and run a backtest, or check your own mix. Press Watch to keep one."],
  ["Ideas", "What do others recommend?", "Compare suggested portfolios and analysts with SPY. Press Watch to keep one."],
  ["Market", "What exists, and what is moving?", "Look up any stock, fund, index or commodity, and its news."],
  ["Wealth", "What do I really own?", "See real accounts, company shares and tax. The figures arrive by themselves."],
];
const WORDS = [
  ["Autopilot", "The one paper portfolio the system manages. It switches at most once in 28 days, and only for something clearly better. Between switches it can still adjust: when your plan or a rule changes, when a holding stops trading, or after the news review."],
  ["Watching", "Portfolios you added. The system never changes or removes them."],
  ["Real money", "Your IBI account, from the statements Muse delivers. The app follows its value and never trades it. Everything else on Home is on paper."],
  ["Backtest", "A trial on past prices. It adds nothing to Home and changes nothing."],
  ["Index core", "Every suggestion starts from index funds (S&P 500, Nasdaq 100 and the funds of your other regions) and bonds, at your risk level. A strategy may add at most 30%, and only if it beat those funds at the same risk in both halves of the learning years. Often none does, and then there is no extra part."],
  ["Same risk", "SPY holds only shares, so it earns more in good years and falls further in bad ones. The fair test for a portfolio with bonds is SPY and bonds mixed to swing as much."],
  ["Since added", "The real result from the day you added a portfolio. It is the only clean test."],
];
const DOES = ["Every two hours while markets are open: new prices and alerts.", "After each US trading day: searches for the best strategy and decides whether Autopilot should change.", "Then: Claude reads the news and reports, and Gemini steps in if that does not arrive.", "Every week: looks for new strategies. Every month: checks which companies are in the indexes."];
const YOURS = ["Your plan: how much, for how long, and how big a fall you can accept.", "Facts the system cannot know. Add them as a rule, such as never hold a stock.", "Every real order. What to buy gives you the list, and you place the orders."];
const H = ({ children }: { children: string }) => <h3 className="text-sm font-semibold mt-5 mb-2">{children}</h3>;
const List = ({ rows }: { rows: string[] }) => <ul className="space-y-1.5 text-xs list-disc pl-4" style={{ color: "var(--text-secondary)" }}>{rows.map((x) => <li key={x}>{x}</li>)}</ul>;
export default function Guide({ onClose }: { onClose: () => void }) {
  return <Modal wide title="How it works" onClose={onClose}><div data-testid="guide">
    <div className="space-y-3">{TABS.map(([t, q, d]) => <div key={t} className="text-xs grid grid-cols-[64px_1fr] gap-x-3"><b className="text-sm">{t}</b><p><span className="font-medium">{q}</span><span className="block" style={{ color: "var(--text-secondary)" }}>{d}</span></p></div>)}</div>
    <H>Yours to decide</H><List rows={YOURS} />
    <H>Done for you</H><List rows={DOES} />
    <H>If you disagree with Autopilot</H><p className="text-xs" style={{ color: "var(--text-secondary)" }}>Undo the last change on Home. Under Controls you can make it ask first, pause it, change the plan, or add a rule. Every change shows what it moves and costs before you confirm.</p>
    <H>Five words</H><div className="space-y-2">{WORDS.map(([w, x]) => <p key={w} className="text-xs"><b>{w}.</b> <span style={{ color: "var(--text-secondary)" }}>{x}</span></p>)}</div>
  </div></Modal>;
}
