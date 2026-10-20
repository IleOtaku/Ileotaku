/** Browser notifications only. PWA installation and response caching are retired.
 * Keep this URL so existing push subscriptions survive the transition. */
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => {
  event.waitUntil(Promise.all([
    caches.keys().then(names => Promise.all(names.filter(name => /^ileotaku-(shell|static|dynamic|covers|chapters)-/.test(name)).map(name => caches.delete(name)))),
    self.clients.claim(),
  ]));
});

// ---------------------------- Push notifications ----------------------------
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { notification: { title: "ÍléOtaku", body: event.data ? event.data.text() : "" } };
  }
  const notification = payload.notification || payload || {};
  const title = notification.title || "ÍléOtaku";
  const type = payload.data && payload.data.type;
  const isCall = type === "INCOMING_CALL";
  const options = {
    body: notification.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-96.png",
    data: { url: (payload.data && payload.data.url) || notification.click_action || "/" },
    // A call stays on screen until it's answered or dismissed (and buzzes) instead of vanishing after a
    // few seconds like an ordinary notification; one tag so a second ring replaces the first.
    ...(isCall ? { tag: "incoming-call", renotify: true, requireInteraction: true, vibrate: [300, 150, 300, 150, 300] } : {}),
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === url && "focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});

