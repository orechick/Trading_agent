"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errMsg } from "@/lib/engine";
import { Modal } from "./SymbolSheet";

interface Ask { title: string; body: string; action: string; safe?: boolean }
interface Toast { text: string; undo?: () => Promise<void> }
const Ctx = createContext<{ ask: (a: Ask) => Promise<boolean>; toast: (t: Toast) => void }>({ ask: async () => false, toast: () => {} });
export const useSafety = () => useContext(Ctx);

/** One confirmation box and one undo bar for the whole app. */
export function SafetyProvider({ children }: { children: ReactNode }) {
  const [q, setQ] = useState<(Ask & { done: (x: boolean) => void }) | null>(null), [t, setT] = useState<Toast | null>(null), [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toast = useCallback((x: Toast) => { if (timer.current) clearTimeout(timer.current); setT(x); timer.current = setTimeout(() => setT(null), 12_000); }, []);
  const ask = useCallback((a: Ask) => new Promise<boolean>((done) => setQ({ ...a, done })), []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const answer = (x: boolean) => { q?.done(x); setQ(null); };
  const undo = async () => { setBusy(true); try { await t?.undo?.(); setT(null); } catch (e) { toast({ text: `Could not undo: ${errMsg(e)}` }); } setBusy(false); };
  return <Ctx.Provider value={{ ask, toast }}>
    {children}
    {q && <Modal title={q.title} onClose={() => answer(false)}><p className="text-xs mb-4" style={{ color: "var(--text-secondary)" }}>{q.body}</p>
      <div className="flex justify-end gap-2"><button className="btn-outline text-xs" onClick={() => answer(false)}>Cancel</button><button data-testid="confirm" className="text-xs font-semibold px-4 py-2 rounded-lg" style={{ background: q.safe ? "var(--accent)" : "var(--red)", color: "#fff" }} onClick={() => answer(true)}>{q.action}</button></div></Modal>}
    {t && <div role="status" data-testid="toast" className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[70] rounded-2xl px-4 py-3 text-xs flex items-center gap-4 max-w-[92vw] sheet-in" style={{ background: "var(--bg-card)", border: "1px solid var(--border-hover)", boxShadow: "var(--shadow)" }}><span>{t.text}</span>{t.undo && <button data-testid="undo" disabled={busy} className="font-bold" style={{ color: "var(--accent-light)" }} onClick={undo}>Undo</button>}</div>}
  </Ctx.Provider>;
}

/** Ask, delete, and offer to bring it back. Resolves to true when it was deleted. */
export function useDelete() {
  const { ask, toast } = useSafety();
  return async (id: number, name: string, restored: () => void): Promise<boolean> => {
    if (!(await ask({ title: `Delete “${name}”?`, body: "It leaves the archive too. You can undo this for a few seconds.", action: "Delete" }))) return false;
    const { wasActive } = await api(`portfolios/${id}`, { method: "DELETE" });
    toast({ text: `Deleted “${name}”.`, undo: async () => { await api(`portfolios/${id}/undelete`, { body: { wasActive } }); restored(); } });
    return true;
  };
}
/** Move a watched portfolio to the archive at once, with a way back. Nothing is lost, so it does not ask. */
export function useStop() {
  const { toast } = useSafety();
  return async (id: number, name: string, restored: () => void): Promise<boolean> => {
    await api(`portfolios/${id}/archive`, { method: "POST" });
    toast({ text: `“${name}” is in the archive.`, undo: async () => { await api(`portfolios/${id}/restore`, { method: "POST" }); restored(); } });
    return true;
  };
}
