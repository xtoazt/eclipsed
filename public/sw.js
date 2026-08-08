/* eclipsed — notification worker. Keeps notifications alive while the tab is backgrounded. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if ("focus" in c) return c.focus();
    if (self.clients.openWindow) {
      try { return await self.clients.openWindow(new URL("eclipsed.svg", self.registration.scope).href); } catch (_) {}
      return self.clients.openWindow(self.registration.scope);
    }
  })());
});
self.addEventListener("push", (e) => {
  let d = { title: "eclipsed", body: "New message" };
  try { d = Object.assign(d, e.data.json()); } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, tag: d.tag || "eclipsed" }));
});
