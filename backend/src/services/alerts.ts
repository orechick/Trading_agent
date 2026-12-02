import type { IndicatorResult } from "./indicators.js";

export interface AlertRecord {
  id: string;
  triggerId: string;
  name: string;
  type: string;
  currentValue: number;
  triggerValue: number;
  action: string;
  actionHe: string;
  priority: string;
  timestamp: string;
  notified: boolean;
}

const alertHistory: AlertRecord[] = [];
const seenAlerts = new Set<string>();
const MAX_HISTORY = 500;

export function checkAlerts(indicators: IndicatorResult[]): AlertRecord[] {
  const newAlerts: AlertRecord[] = [];
  const now = new Date().toISOString();
  const hourKey = now.slice(0, 13);

  for (const ind of indicators) {
    if (!ind.triggered || ind.currentValue == null) continue;

    const dedupKey = `${ind.id}_${hourKey}`;
    if (seenAlerts.has(dedupKey)) continue;
    seenAlerts.add(dedupKey);

    const alert: AlertRecord = {
      id: `${ind.id}_${Date.now()}`,
      triggerId: ind.id,
      name: ind.name,
      type: ind.type,
      currentValue: ind.currentValue,
      triggerValue: ind.triggerValue,
      action: ind.action,
      actionHe: ind.actionHe,
      priority: ind.priority,
      timestamp: now,
      notified: false,
    };
    newAlerts.push(alert);
    alertHistory.unshift(alert);
  }

  if (alertHistory.length > MAX_HISTORY) alertHistory.length = MAX_HISTORY;

  if (seenAlerts.size > 5000) {
    const recent = [...seenAlerts].slice(-2000);
    seenAlerts.clear();
    recent.forEach((k) => seenAlerts.add(k));
  }

  return newAlerts;
}

export function getAlertHistory(limit = 50): AlertRecord[] {
  return alertHistory.slice(0, limit);
}

export async function sendTelegramAlert(alerts: AlertRecord[]): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId || alerts.length === 0) return false;

  const lines = alerts.map((a) => {
    const icon = a.type === "buy_signal" ? "🟢" : a.type === "sell_signal" ? "🔴" : "🟡";
    return `${icon} *${a.name}*: ${a.currentValue?.toFixed(2)} (trigger: ${a.triggerValue})\n${a.actionHe}`;
  });

  const text = `📊 *Trading Alert*\n\n${lines.join("\n\n")}`;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "Markdown" }),
    });
    alerts.forEach((a) => { a.notified = true; });
    return true;
  } catch { return false; }
}
