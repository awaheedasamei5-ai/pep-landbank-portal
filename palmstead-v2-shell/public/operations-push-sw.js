/* Browser-owned worker: push continues through the browser's push service when
   the Palmstead tab is closed. Alert visibility and sound still follow device settings. */
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let message = {};
      try {
        message = event.data ? event.data.json() : {};
      } catch {
        message = { title: "Palmstead reminder", body: event.data?.text() ?? "You have an Operations reminder." };
      }
      const title = typeof message.title === "string" ? message.title : "Palmstead reminder";
      const options = {
        body: typeof message.body === "string" ? message.body : "Open Operations to review your schedule.",
        icon: typeof message.icon === "string" ? message.icon : "/icon-512.png",
        badge: typeof message.badge === "string" ? message.badge : "/favicon-32.png",
        tag: typeof message.tag === "string" ? message.tag : "palmstead-operations-reminder",
        data: { url: typeof message.url === "string" ? message.url : "/dashboard/operations" },
      };
      await self.registration.showNotification(title, options);
    })(),
  );
});

function deliverReminderCue(client, view, taskReminderRef) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    let timeout;
    const finish = (received) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(received);
    };
    channel.port1.onmessage = ({ data }) => {
      if (data === "palmstead:operations-reminder-received") finish(true);
    };
    timeout = setTimeout(() => finish(false), 1200);
    try {
      client.postMessage({ type: "palmstead:operations-reminder-open", view, taskReminderRef }, [channel.port2]);
    } catch {
      channel.port2.close();
      finish(false);
    }
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const origin = self.location.origin;
  const base = new URL("/dashboard/operations", origin);
  let dest = base.href;
  let taskReminderRef = null;
  try {
    const candidate = new URL(event.notification.data?.url ?? base.href, origin);
    if (candidate.origin === origin && candidate.pathname === base.pathname &&
        candidate.searchParams.get("view") === "schedule") {
      base.searchParams.set("view", "schedule");
      const ref = /^#task-reminder=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(candidate.hash)?.[1];
      if (ref) {
        taskReminderRef = ref.toLowerCase();
        base.hash = "task-reminder=" + taskReminderRef;
      }
      dest = base.href;
    }
  } catch {}
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appWindows = clients.filter((client) => {
      try { return new URL(client.url).origin === origin; } catch { return false; }
    });
    if (appWindows.length) {
      for (const client of appWindows) {
        try { await client.focus(); } catch { continue; }
        if (await deliverReminderCue(client, base.searchParams.has("view") ? "schedule" : "overview", taskReminderRef)) return;
        break; // Leave the user on the tab we already focused.
      }
      // An older open shell cannot answer the cue. Give guidance without
      // overwriting a draft or repeating the fallback on its own next tap.
      if (event.notification.data?.manualHandoff !== true) {
        await self.registration.showNotification("Palmstead Operations reminder", {
          body: "Your current tab was kept open. When ready, open Operations from the Palmstead menu.",
          icon: "/icon-512.png",
          badge: "/favicon-32.png",
          tag: "palmstead-operations-manual-handoff",
          silent: true,
          data: { url: dest, manualHandoff: true },
        }).catch(() => { /* Notifications may have been disabled after delivery. */ });
      }
      return; // openWindow can reuse an installed app window.
    }
    await self.clients.openWindow?.(dest);
  })());
});
