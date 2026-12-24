"use client";

import { useActionState, useState } from "react";
import { newConnectorToken } from "@/lib/actions";
import { Submit } from "./Submit";

export function CopyButton({ text, label = "העתק" }: { text: string; label?: string }) {
  const [note, setNote] = useState(label);
  return <button type="button" className="btn-ghost" onClick={() => navigator.clipboard.writeText(text).then(() => setNote("הועתק"), () => setNote("סמנו והעתיקו ידנית"))}>{note}</button>;
}

export function ConnectorCode({ scopes }: { scopes: [string, string][] }) {
  const [code, action] = useActionState(newConnectorToken, null);
  return (
    <form action={action}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1"><span className="label">שם, כדי לזהות אותו אחר כך</span><input name="name" className="input" placeholder="Muse" maxLength={60} /></label>
        <label className="flex-1"><span className="label">למי הקוד</span><select name="scope" className="input">{scopes.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
        <Submit>צור קוד</Submit>
      </div>
      {code ? (
        <div className="mt-3 rounded-lg border border-line bg-paper p-3" role="status">
          <p className="mb-2 text-sm">הקוד מוצג פעם אחת בלבד:</p>
          <div className="flex flex-wrap items-center gap-2"><code dir="ltr" className="min-w-0 flex-1 break-all text-xs">{code}</code><CopyButton key={code} text={code} /></div>
        </div>
      ) : null}
    </form>
  );
}
