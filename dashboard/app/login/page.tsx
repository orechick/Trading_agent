"use client";

import { useState, type FormEvent } from "react";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      if (res.ok) { window.location.href = "/"; return; }
      const data = await res.json().catch(() => null);
      setError(data?.error ?? `Sign-in failed (HTTP ${res.status})`);
    } catch { setError("Could not reach the server."); }
    setBusy(false);
  };

  return (
    <main className="min-h-screen flex items-center justify-center px-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-lg font-bold">AutoTrader PRO</h1>
          <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Enter the dashboard password to continue.</p>
        </div>
        <div>
          <label htmlFor="password" className="stat-label">Password</label>
          <input id="password" type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg px-3 py-2 text-sm mt-1" style={{ background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text)" }} />
        </div>
        {error && <p className="text-xs" role="alert" style={{ color: "var(--red)" }}>{error}</p>}
        <button type="submit" disabled={busy || !password} className="btn-primary w-full" style={busy || !password ? { opacity: 0.5 } : undefined}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-muted)" }}>The password is the DASHBOARD_PASSWORD variable on the dashboard service in Railway.</p>
      </form>
    </main>
  );
}
