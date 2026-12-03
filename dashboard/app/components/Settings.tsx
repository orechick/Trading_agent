"use client";

import { useState, useEffect, useCallback } from "react";

interface SettingsProps {
  tier: string;
  onTierChange: (t: string) => void;
}

interface HealthStatus {
  status: string;
  uptime: number;
  lastIndicatorCheck: string | null;
  services: Record<string, boolean>;
}

const RISK_LABELS: Record<number, string> = {
  1: "Ultra Conservative — Preserve capital at all costs. Bonds and cash-heavy.",
  2: "Very Conservative — Minimal equity exposure, inflation protection.",
  3: "Conservative — Small equity allocation, focus on income.",
  4: "Moderately Conservative — Balanced with bond tilt.",
  5: "Moderate — Classic 60/40 balanced approach.",
  6: "Moderately Aggressive — Equity tilt with some bonds.",
  7: "Growth — Primarily equities, reduced fixed income.",
  8: "Aggressive Growth — High equity, tactical positions.",
  9: "Very Aggressive — Concentrated equity, sector bets.",
  10: "Maximum Risk — All-in on highest-conviction ideas.",
};

const HORIZONS = [
  { value: "1w", label: "1 Week" },
  { value: "1m", label: "1 Month" },
  { value: "3m", label: "3 Months" },
  { value: "6m", label: "6 Months" },
  { value: "1y", label: "1 Year" },
  { value: "3y", label: "3 Years" },
  { value: "5y", label: "5 Years" },
];

const REBALANCE_FREQ = ["Weekly", "Monthly", "Quarterly"];

export default function Settings({ tier, onTierChange }: SettingsProps) {
  const [riskLevel, setRiskLevel] = useState(5);
  const [defaultHorizon, setDefaultHorizon] = useState("1y");
  const [capitalUS, setCapitalUS] = useState(4100);
  const [capitalIL, setCapitalIL] = useState(85000);
  const [rebalanceThreshold, setRebalanceThreshold] = useState(25);
  const [rebalanceFreq, setRebalanceFreq] = useState("Monthly");
  const [telegramAlerts, setTelegramAlerts] = useState(false);
  const [alertPriority, setAlertPriority] = useState<"high" | "medium" | "all">("medium");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const s = localStorage.getItem("app_settings");
      if (s) {
        const parsed = JSON.parse(s);
        if (parsed.riskLevel) setRiskLevel(parsed.riskLevel);
        if (parsed.defaultHorizon) setDefaultHorizon(parsed.defaultHorizon);
        if (parsed.capitalUS) setCapitalUS(parsed.capitalUS);
        if (parsed.capitalIL) setCapitalIL(parsed.capitalIL);
        if (parsed.rebalanceThreshold) setRebalanceThreshold(parsed.rebalanceThreshold);
        if (parsed.rebalanceFreq) setRebalanceFreq(parsed.rebalanceFreq);
        if (parsed.telegramAlerts != null) setTelegramAlerts(parsed.telegramAlerts);
        if (parsed.alertPriority) setAlertPriority(parsed.alertPriority);
      }
    } catch { /* ignore */ }
  }, []);

  const saveSettings = useCallback(() => {
    try {
      localStorage.setItem("app_settings", JSON.stringify({
        riskLevel, defaultHorizon, capitalUS, capitalIL,
        rebalanceThreshold, rebalanceFreq, telegramAlerts, alertPriority,
      }));
      localStorage.setItem("optimizer_settings", JSON.stringify({
        riskLevel, horizon: defaultHorizon, capitalUS, capitalIL,
      }));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch { /* ignore */ }
  }, [riskLevel, defaultHorizon, capitalUS, capitalIL, rebalanceThreshold, rebalanceFreq, telegramAlerts, alertPriority]);

  useEffect(() => {
    (async () => {
      setHealthLoading(true);
      try {
        const res = await fetch("/api/health");
        if (res.ok) setHealth(await res.json());
      } catch { /* ignore */ }
      setHealthLoading(false);
    })();
  }, []);

  const statusDot = (ok: boolean) => (
    <span className="inline-block w-2 h-2 rounded-full" style={{ background: ok ? "var(--green)" : "var(--red)" }} />
  );

  return (
    <div className="space-y-6 fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-bold">Settings</h2>
          <p className="text-xs" style={{ color: "var(--text-muted)" }}>Configure your portfolio parameters and connections</p>
        </div>
        <button onClick={saveSettings} className="btn-primary flex items-center gap-2">
          {saved ? (
            <><span style={{ color: "var(--green)" }}>&#10003;</span> Saved</>
          ) : (
            "Save Settings"
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Risk Profile */}
        <div className="card">
          <h3 className="text-sm font-bold mb-4">Risk Profile</h3>
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="stat-label">Risk Level</label>
                <span className="mono text-sm font-bold" style={{ color: "var(--accent-light)" }}>{riskLevel} / 10</span>
              </div>
              <input type="range" min={1} max={10} value={riskLevel} onChange={(e) => setRiskLevel(parseInt(e.target.value))}
                className="w-full h-1.5 rounded-full appearance-none cursor-pointer"
                style={{ background: `linear-gradient(to right, var(--green) 0%, var(--yellow) 50%, var(--red) 100%)` }} />
              <p className="text-[10px] mt-2 leading-relaxed" style={{ color: "var(--text-muted)" }}>
                {RISK_LABELS[riskLevel]}
              </p>
            </div>

            <div>
              <label className="stat-label">Default Investment Horizon</label>
              <div className="grid grid-cols-4 gap-1.5 mt-1.5">
                {HORIZONS.map((h) => (
                  <button key={h.value} onClick={() => setDefaultHorizon(h.value)}
                    className={`py-1.5 rounded-lg text-[10px] font-bold transition-all ${defaultHorizon === h.value ? "text-white" : ""}`}
                    style={defaultHorizon === h.value
                      ? { background: "var(--accent)" }
                      : { color: "var(--text-muted)", background: "rgba(255,255,255,0.03)" }}>
                    {h.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Portfolio Config */}
        <div className="card">
          <h3 className="text-sm font-bold mb-4">Portfolio Configuration</h3>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="stat-label">US Capital (USD)</label>
                <div className="relative mt-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs" style={{ color: "var(--text-muted)" }}>$</span>
                  <input type="number" value={capitalUS} onChange={(e) => setCapitalUS(Number(e.target.value))}
                    className="w-full mono text-sm font-semibold rounded-lg py-2 pl-7 pr-3 outline-none"
                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text)" }} />
                </div>
              </div>
              <div>
                <label className="stat-label">IL Capital (ILS)</label>
                <div className="relative mt-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs" style={{ color: "var(--text-muted)" }}>&#8362;</span>
                  <input type="number" value={capitalIL} onChange={(e) => setCapitalIL(Number(e.target.value))}
                    className="w-full mono text-sm font-semibold rounded-lg py-2 pl-7 pr-3 outline-none"
                    style={{ background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text)" }} />
                </div>
              </div>
            </div>

            <div>
              <label className="stat-label">Rebalance Drift Threshold</label>
              <div className="flex items-center gap-3 mt-1.5">
                <input type="range" min={5} max={50} value={rebalanceThreshold}
                  onChange={(e) => setRebalanceThreshold(parseInt(e.target.value))}
                  className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer"
                  style={{ background: "rgba(255,255,255,0.1)" }} />
                <span className="mono text-xs font-bold w-10 text-right" style={{ color: "var(--accent-light)" }}>
                  {rebalanceThreshold}%
                </span>
              </div>
            </div>

            <div>
              <label className="stat-label">Rebalance Frequency</label>
              <div className="flex gap-2 mt-1.5">
                {REBALANCE_FREQ.map((f) => (
                  <button key={f} onClick={() => setRebalanceFreq(f)}
                    className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold transition-all ${rebalanceFreq === f ? "text-white" : ""}`}
                    style={rebalanceFreq === f
                      ? { background: "var(--accent)" }
                      : { color: "var(--text-muted)", background: "rgba(255,255,255,0.03)" }}>
                    {f}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Connections */}
        <div className="card">
          <h3 className="text-sm font-bold mb-4">Connections</h3>
          {healthLoading ? (
            <div className="flex items-center gap-3 py-4">
              <span className="spinner w-4 h-4" style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }} />
              <span className="text-xs" style={{ color: "var(--text-muted)" }}>Checking connections...</span>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between py-2 px-3 rounded-lg" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="flex items-center gap-2.5">
                  {statusDot(!!health)}
                  <span className="text-xs font-semibold">IBKR Connection</span>
                </div>
                <span className={health ? "badge-green" : "badge-red"}>
                  {health ? "Connected" : "Disconnected"}
                </span>
              </div>

              <div className="flex items-center justify-between py-2 px-3 rounded-lg" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="flex items-center gap-2.5">
                  {statusDot(!!health?.services?.llm)}
                  <span className="text-xs font-semibold">Claude API</span>
                </div>
                <span className="badge-neutral">{health?.services?.llm ? "Configured" : "Not set"}</span>
              </div>

              <div className="flex items-center justify-between py-2 px-3 rounded-lg" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="flex items-center gap-2.5">
                  {statusDot(!!health?.services?.indicators)}
                  <span className="text-xs font-semibold">FRED API</span>
                </div>
                <span className="badge-neutral">{health?.services?.indicators ? "Configured" : "Not set"}</span>
              </div>

              <div className="flex items-center justify-between py-2 px-3 rounded-lg" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="flex items-center gap-2.5">
                  {statusDot(false)}
                  <span className="text-xs font-semibold">Telegram Bot</span>
                </div>
                <span className="badge-neutral">Not set</span>
              </div>

              {health && (
                <div className="pt-2 mt-2" style={{ borderTop: "1px solid var(--border)" }}>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Backend uptime</span>
                    <span className="mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                      {Math.floor(health.uptime / 3600)}h {Math.floor((health.uptime % 3600) / 60)}m
                    </span>
                  </div>
                  {health.lastIndicatorCheck && (
                    <div className="flex items-center justify-between mt-1">
                      <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Last indicator check</span>
                      <span className="mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                        {new Date(health.lastIndicatorCheck).toLocaleTimeString()}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Notifications */}
        <div className="card">
          <h3 className="text-sm font-bold mb-4">Notifications</h3>
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold">Telegram Alerts</p>
                <p className="text-[10px]" style={{ color: "var(--text-muted)" }}>Receive alerts via Telegram bot</p>
              </div>
              <button onClick={() => setTelegramAlerts(!telegramAlerts)}
                className="relative w-10 h-5 rounded-full transition-all"
                style={{ background: telegramAlerts ? "var(--accent)" : "rgba(255,255,255,0.1)" }}>
                <span className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform"
                  style={{ transform: telegramAlerts ? "translateX(20px)" : "translateX(0)" }} />
              </button>
            </div>

            <div>
              <label className="stat-label">Alert Priority Threshold</label>
              <div className="flex gap-2 mt-1.5">
                {([
                  { value: "high" as const, label: "High Only" },
                  { value: "medium" as const, label: "Medium+" },
                  { value: "all" as const, label: "All" },
                ]).map((p) => (
                  <button key={p.value} onClick={() => setAlertPriority(p.value)}
                    className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold transition-all ${alertPriority === p.value ? "text-white" : ""}`}
                    style={alertPriority === p.value
                      ? { background: "var(--accent)" }
                      : { color: "var(--text-muted)", background: "rgba(255,255,255,0.03)" }}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* About */}
      <div className="card">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold">About</h3>
            <p className="text-[10px] mt-0.5" style={{ color: "var(--text-muted)" }}>
              AutoTrader Portfolio Management System v1.0.0
            </p>
          </div>
          <div className="flex items-center gap-4">
            <a href="https://github.com/orechick/Trading_agent" target="_blank" rel="noopener noreferrer"
              className="text-[10px] font-semibold hover:underline" style={{ color: "var(--accent-light)" }}>
              GitHub
            </a>
            <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
              Built with Next.js + Express
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
