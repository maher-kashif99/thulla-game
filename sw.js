/* Thulla Game notifications service worker.
   Purpose: registration.showNotification() for invite / reservation /
   DM / friend-online notifications (the page Notification constructor
   is blocked on Android Chrome). Deliberately NO fetch handler and NO
   caching: the app must always load the latest deployed version. */
"use strict";
self.addEventListener("install", function () {
  self.skipWaiting();
});
self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var chatPid = event.notification.data && event.notification.data.chatPid;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (clients) {
      for (var i = 0; i < clients.length; i++) {
        var client = clients[i];
        if ("focus" in client) {
          client.focus();
          if (chatPid) client.postMessage({ type: "thulla-open-chat", chatPid: chatPid });
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow("./");
    })
  );
});
