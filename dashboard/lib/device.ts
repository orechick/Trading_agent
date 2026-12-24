import { api } from "./engine";

export type Theme = "auto" | "light" | "dark";
export const readTheme = (): Theme => { try { const t = localStorage.getItem("theme"); return t === "light" || t === "dark" ? t : "auto"; } catch { return "auto"; } };
export function applyTheme(t: Theme) {
  try { if (t === "auto") localStorage.removeItem("theme"); else localStorage.setItem("theme", t); } catch { /* private window */ }
  document.documentElement.dataset.theme = t === "auto" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : t;
}
/** Runs before the first paint, so the page never flashes in the other theme. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");document.documentElement.dataset.theme=t==="light"||t==="dark"?t:matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}catch(e){document.documentElement.dataset.theme="dark"}`;

// ---------- notifications, also while the app is closed ----------
export type PushState = "on" | "off" | "blocked" | "install" | "unsupported";
export async function pushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") return /iphone|ipad/i.test(navigator.userAgent) ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) && Notification.permission === "granted" ? "on" : "off";
}
const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export async function pushOn(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== "granted") return pushState();
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready, { key } = await api("push/key");
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await api("push/devices", { body: sub.toJSON() });
  return "on";
}
export async function pushOff(): Promise<PushState> {
  const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
  if (sub) { await api("push/devices/remove", { body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
  return "off";
}
