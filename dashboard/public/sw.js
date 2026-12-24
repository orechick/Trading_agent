// Shows notifications sent by the server and opens the app when one is pressed. Nothing is cached.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* empty message */ }
  e.waitUntil(self.registration.showNotification(d.title || "AutoTrader", { body: d.body || "", icon: "/icon-192.png", badge: "/badge.png", data: { hash: d.hash || "home" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = `/#${e.notification.data?.hash || "home"}`;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => { const c = list[0]; return c ? c.focus().then((w) => w.navigate(url)) : self.clients.openWindow(url); }));
});
