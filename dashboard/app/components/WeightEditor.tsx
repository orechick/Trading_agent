"use client";

import { useState } from "react";
import { api, errMsg } from "@/lib/engine";
import { ErrorBox, inputStyle, Spinner } from "./ui";
import { Modal } from "./SymbolSheet";
import MixEditor, { fromRows, toRows, totalOf, type Rows } from "./MixEditor";

/** Change an existing portfolio, or enter a mix in a dialog. Saving an edited system portfolio creates your own copy. */
export default function WeightEditor({ title, hint, name: name0, weights, parentId, onClose, onSaved, onSubmit }: { title: string; hint?: string; name?: string; weights: Record<string, number>; parentId?: number; onClose: () => void; onSaved?: (id: number) => void; onSubmit?: (b: { name?: string; weights: Record<string, number> }) => Promise<void> }) {
  const [name, setName] = useState(name0 ?? ""), [rows, setRows] = useState<Rows>(() => toRows(weights)), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), off = busy || totalOf(rows) <= 0;
  const save = async () => {
    setBusy(true); setErr(null); const b = { name: name.trim() || undefined, weights: fromRows(rows) };
    try { if (onSubmit) await onSubmit(b); else onSaved?.((await api("portfolios", { body: { ...b, parentId } })).id); } catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  return <Modal title={title} onClose={onClose}><div className="space-y-3" data-testid="editor">{hint && <p className="text-xs" style={{ color: "var(--text-muted)" }}>{hint}</p>}
    <input aria-label="Portfolio name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name" style={{ ...inputStyle, width: "100%" }} />
    <MixEditor rows={rows} setRows={setRows} /><ErrorBox error={err} />
    <button onClick={save} disabled={off} data-testid="editor-save" className="btn-primary text-xs w-full" style={off ? { opacity: 0.5 } : undefined}>{busy ? <Spinner /> : "Save"}</button></div></Modal>;
}
