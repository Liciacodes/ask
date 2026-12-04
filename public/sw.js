// Ask's service worker: it shows a reminder when its push arrives, even with no Ask tab open, and opens Ask when the
// notification is clicked. Its Snooze 10 min and Done buttons change the reminder without opening Ask; a browser
// that shows no buttons (iPhone) only ever opens Ask. It caches nothing.

// "Friday 27 Nov, 6:00 PM": in the browser's own language, on the reminder's own clock, like the cards and the bar.
function whenOf(dueAt, timeZone) {
  const at = new Date(dueAt)
  try {
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone }).format(at)
    const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone }).format(at)
    const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short", timeZone }).format(at)
    return `${weekday} ${day}, ${time}`
  } catch {
    return at.toLocaleString()
  }
}

self.addEventListener("push", (event) => {
  let reminder = null
  try {
    reminder = event.data ? event.data.json() : null
  } catch {
    reminder = null
  }
  if (!reminder || typeof reminder.title !== "string") return
  event.waitUntil(
    self.registration.showNotification(reminder.title, {
      body: whenOf(reminder.due_at, reminder.timezone),
      // One notification per reminder: a second for the same one would replace the first, never stack.
      tag: `reminder-${reminder.id}`,
      icon: "/icon/192",
      // The buttons need the reminder and the time this notification is for.
      data: { url: "/", id: reminder.id, due_at: reminder.due_at },
      actions: [
        { action: "snooze", title: "Snooze 10 min" },
        { action: "done", title: "Done" },
      ],
    })
  )
})

async function askWindows() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  return windows.filter((client) => new URL(client.url).origin === self.location.origin)
}

async function openAsk() {
  const [ask] = await askWindows()
  if (ask) return ask.focus()
  return self.clients.openWindow("/")
}

// Snooze or Done, on this origin, so the owner's cookie goes with it. Snooze sends the time this notification was
// for: a second tap finds the reminder already moved, and the server leaves it be. Throws unless the server agreed.
async function act(action, { id, due_at }) {
  const path = `/api/reminders/${encodeURIComponent(id)}/${action === "snooze" ? "snooze" : "done"}`
  const response =
    action === "snooze"
      ? await fetch(path, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ due_at }),
        })
      : await fetch(path, { method: "PUT", credentials: "same-origin" })
  if (!response.ok) throw new Error(`${action} answered ${response.status}`)
  const reminder = await response.json()
  // An open Ask shows the change on the reminder's card at once.
  for (const ask of await askWindows()) ask.postMessage({ type: "reminder-changed", reminder })
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const action = event.action
  event.waitUntil(
    (async () => {
      if ((action === "snooze" || action === "done") && typeof data.id === "string" && typeof data.due_at === "string") {
        try {
          return await act(action, data)
        } catch {
          // Not changed (someone else's, gone, offline): open Ask, as a tap on the notification does.
        }
      }
      return openAsk()
    })()
  )
})
