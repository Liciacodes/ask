import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { describe, expect, test, vi } from "vitest"

// public/sw.js, run in a sandbox with a stand-in for the browser's `self`, `clients` and `fetch`: what a notification
// shows, and what its buttons and a tap do. Nothing here leaves the process.

const source = readFileSync("public/sw.js", "utf8")
const ID = "0b8e4a4e-3f1c-4a7a-9d55-5b2f3b8c9e10"
const DUE = "2026-12-02T09:00:00.000Z"

type Handler = (event: unknown) => void

type Options = { answer?: Response | Error; openTab?: boolean }

function worker({ answer = new Response(JSON.stringify({ id: ID, status: "pending" }), { status: 200 }), openTab = false }: Options = {}) {
  const handlers = new Map<string, Handler>()
  const tab = { url: "https://ask.test/", focus: vi.fn(async () => tab), postMessage: vi.fn() }
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async () => {
    if (answer instanceof Error) throw answer
    return answer
  })
  const self = {
    location: { origin: "https://ask.test" },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    registration: { showNotification: vi.fn(async () => {}) },
    clients: { matchAll: vi.fn(async () => (openTab ? [tab] : [])), openWindow: vi.fn(async () => null) },
  }
  runInNewContext(source, { self, fetch, Intl, URL, Date, JSON, encodeURIComponent })

  // Runs an event the way the browser does, and waits for what it asked to wait for.
  async function dispatch(type: string, event: object) {
    let wait: Promise<unknown> = Promise.resolve()
    handlers.get(type)!({ ...event, waitUntil: (promise: Promise<unknown>) => (wait = promise) })
    await wait
  }
  const notification = { close: vi.fn(), data: { url: "/", id: ID, due_at: DUE } }
  const click = (action: string) => dispatch("notificationclick", { action, notification })
  return { self, fetch, tab, notification, dispatch, click }
}

describe("a reminder's notification", () => {
  test("shows its title, the reminder and its time for the buttons, and Snooze 10 min and Done", async () => {
    const sw = worker()
    const payload = { id: ID, title: "Call Dad", due_at: DUE, timezone: "Africa/Lagos" }

    await sw.dispatch("push", { data: { json: () => payload } })

    expect(sw.self.registration.showNotification).toHaveBeenCalledWith(
      "Call Dad",
      expect.objectContaining({
        tag: `reminder-${ID}`,
        data: { url: "/", id: ID, due_at: DUE },
        actions: [
          { action: "snooze", title: "Snooze 10 min" },
          { action: "done", title: "Done" },
        ],
      })
    )
  })

  test("Snooze sends the time it was for, on this origin, and tells an open Ask instead of opening one", async () => {
    const sw = worker({ openTab: true })

    await sw.click("snooze")

    expect(sw.notification.close).toHaveBeenCalled()
    expect(sw.fetch).toHaveBeenCalledWith(`/api/reminders/${ID}/snooze`, expect.objectContaining({ method: "POST", credentials: "same-origin" }))
    expect(JSON.parse(String(sw.fetch.mock.calls[0][1]?.body))).toEqual({ due_at: DUE })
    expect(sw.tab.postMessage).toHaveBeenCalledWith({ type: "reminder-changed", reminder: { id: ID, status: "pending" } })
    expect(sw.tab.focus).not.toHaveBeenCalled()
    expect(sw.self.clients.openWindow).not.toHaveBeenCalled()
  })

  test("Done marks it done", async () => {
    const sw = worker()

    await sw.click("done")

    expect(sw.fetch).toHaveBeenCalledWith(`/api/reminders/${ID}/done`, expect.objectContaining({ method: "PUT", credentials: "same-origin" }))
    expect(sw.self.clients.openWindow).not.toHaveBeenCalled()
  })

  test("when the server says no, or can't be reached, the button opens Ask instead", async () => {
    for (const answer of [new Response(JSON.stringify({ error: "Reminder not found" }), { status: 404 }), new TypeError("Failed to fetch")]) {
      const sw = worker({ answer })
      await sw.click("snooze")
      expect(sw.self.clients.openWindow).toHaveBeenCalledWith("/")
    }
  })

  test("a tap on the notification itself opens Ask, or brings an open one forward, and changes nothing", async () => {
    const closed = worker()
    await closed.click("")
    expect(closed.fetch).not.toHaveBeenCalled()
    expect(closed.self.clients.openWindow).toHaveBeenCalledWith("/")

    const open = worker({ openTab: true })
    await open.click("")
    expect(open.tab.focus).toHaveBeenCalled()
    expect(open.self.clients.openWindow).not.toHaveBeenCalled()
  })
})
