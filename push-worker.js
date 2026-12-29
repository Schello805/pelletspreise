self.addEventListener("push", event => {
  const { body } = event.data.json();
  event.waitUntil(self.registration.showNotification("Pelletpreis-Checker", { body, icon: "/pellet.svg" }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/#alarms"));
});
