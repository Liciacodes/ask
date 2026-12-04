import { createECDH, randomBytes } from "node:crypto"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { GET as cron } from "@/app/api/cron/schedule-notifications/route"
import { POST as notify } from "@/app/api/notify/route"
import { DELETE as undone, PUT as done } from "@/app/api/reminders/[id]/done/route"
import { POST as snooze } from "@/app/api/reminders/[id]/snooze/route"
import { db } from "@/lib/db"
import { SNOOZE_MS } from "@/lib/reminder-store"
import { LOCAL_SESSION_COOKIE, signIn } from "@/lib/session"
import { fakePushEndpoint, signLikeQStash, startFakePush, startFakeQStash } from "../../scripts/fake-notify.mjs"
import { context, OTHER_VISITOR, request, saveReminder, setUpTestDatabase, TEST_VISITOR, visitorCookie } from "./helpers"

// A notification's Snooze and Done (public/sw.js), and Done from the card, against the fakes in
// scripts/fake-notify.mjs: a QStash and a push service on 127.0.0.1. Nothing reaches Upstash or a real push service.

setUpTestDatabase()

let qstash: Awaited<ReturnType<typeof startFakeQStash>>
let push: Awaited<ReturnType<typeof startFakePush>>
beforeAll(async () => {
  qstash = await startFakeQStash()
  push = await startFakePush()
})
afterAll(async () => {
  await qstash.close()
  await push.close()
})
beforeEach(() => {
  qstash.state.published.length = 0
  qstash.state.down = false
  push.state.received.length = 0
  push.state.answers.clear()
})

const NOTIFY_URL = `${process.env.ASK_SITE_URL}/api/notify`
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const fromNow = (ms: number) => new Date(Date.now() + ms)

async function subscribed(owner: string, name: string) {
  const ecdh = createECDH("prime256v1")
  ecdh.generateKeys()
  return db.pushSubscription.create({
    data: { ownerId: owner, endpoint: fakePushEndpoint(name), p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") },
  })
}

// QStash's call at a reminder's time, signed as QStash signs it.
function qstashCall(reminder: { id: string; dueAt: Date }) {
  const body = JSON.stringify({ id: reminder.id, due_at: reminder.dueAt.toISOString() })
  return new Request(NOTIFY_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "upstash-signature": signLikeQStash(body, NOTIFY_URL) },
    body,
  })
}

// A reminder whose notification went out a minute ago, as the notification's buttons find it.
const notified = (data: Parameters<typeof saveReminder>[0] = {}) =>
  saveReminder({ dueAt: fromNow(-MINUTE), status: "sent", sentAt: fromNow(-MINUTE), ...data })

const snoozeFrom = (id: string, dueAt: Date | string, cookie?: string) =>
  snooze(request("POST", `/api/reminders/${id}/snooze`, { due_at: typeof dueAt === "string" ? dueAt : dueAt.toISOString() }, cookie ? { cookie } : {}), context(id))
const markDone = (id: string, cookie?: string) => done(request("PUT", `/api/reminders/${id}/done`, undefined, cookie ? { cookie } : {}), context(id))
const markUndone = (id: string, cookie?: string) => undone(request("DELETE", `/api/reminders/${id}/done`, undefined, cookie ? { cookie } : {}), context(id))
const stored = (id: string) => db.reminder.findUniqueOrThrow({ where: { id } })

describe("POST /api/reminders/:id/snooze, a notification's Snooze 10 min", () => {
  test("the reminder comes back in 10 minutes: waiting again, with a message scheduled for its new time", async () => {
    await subscribed(TEST_VISITOR, "phone")
    const reminder = await notified()

    const before = Date.now()
    const response = await snoozeFrom(reminder.id, reminder.dueAt)
    const after = Date.now()

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ id: reminder.id, status: "pending", sent_at: null, done_at: null })
    const dueAt = Date.parse(body.due_at)
    expect(dueAt).toBeGreaterThanOrEqual(before + SNOOZE_MS)
    expect(dueAt).toBeLessThanOrEqual(after + SNOOZE_MS)

    // Scheduled the way a new reminder is: at its time, deduplicated by the reminder and that time.
    expect(qstash.state.published).toHaveLength(1)
    expect(qstash.state.published[0]).toMatchObject({
      notBefore: Math.floor(dueAt / 1000),
      deduplicationId: `${reminder.id}-${dueAt}`,
      body: { id: reminder.id, due_at: body.due_at },
    })
    expect((await stored(reminder.id)).notifyScheduledFor?.getTime()).toBe(dueAt)
  })

  test("its new message sends the notification once; the old time's message sends nothing", async () => {
    await subscribed(TEST_VISITOR, "phone")
    const reminder = await notified()
    await snoozeFrom(reminder.id, reminder.dueAt)
    const snoozed = await stored(reminder.id)

    expect(await (await notify(qstashCall(reminder))).json()).toEqual({ outcome: "skipped" })
    expect(await (await notify(qstashCall(snoozed))).json()).toEqual({ outcome: "sent" })
    expect(await (await notify(qstashCall(snoozed))).json()).toEqual({ outcome: "skipped" })
    expect(push.state.received).toHaveLength(1)
    expect((await stored(reminder.id)).status).toBe("sent")
  })

  test("the same notification's Snooze again changes nothing: the reminder comes back as it is", async () => {
    await subscribed(TEST_VISITOR, "phone")
    const reminder = await notified()
    const first = await (await snoozeFrom(reminder.id, reminder.dueAt)).json()

    const again = await snoozeFrom(reminder.id, reminder.dueAt)

    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(first)
    expect((await stored(reminder.id)).dueAt.toISOString()).toBe(first.due_at)
    expect(qstash.state.published).toHaveLength(1)
  })

  test("two snoozes at once move it once", async () => {
    await subscribed(TEST_VISITOR, "phone")
    const reminder = await notified()

    const answers = await Promise.all([snoozeFrom(reminder.id, reminder.dueAt), snoozeFrom(reminder.id, reminder.dueAt)])

    expect(answers.map((answer) => answer.status)).toEqual([200, 200])
    const [a, b] = await Promise.all(answers.map((answer) => answer.json()))
    expect(a.due_at).toBe(b.due_at)
    expect(qstash.state.published).toHaveLength(1)
  })

  test("a cancelled reminder isn't snoozed", async () => {
    const reminder = await notified({ status: "cancelled" })

    const response = await snoozeFrom(reminder.id, reminder.dueAt)

    expect(response.status).toBe(409)
    expect(await stored(reminder.id)).toEqual(reminder)
    expect(qstash.state.published).toEqual([])
  })

  test("a snooze of a done reminder brings it back, not done", async () => {
    const reminder = await notified({ doneAt: fromNow(-MINUTE) })

    const body = await (await snoozeFrom(reminder.id, reminder.dueAt)).json()

    expect(body.done_at).toBeNull()
    expect(body.status).toBe("pending")
  })

  test("it needs the time the notification was for", async () => {
    const reminder = await notified()

    for (const sent of [{}, { due_at: "in ten minutes" }, { due_at: reminder.dueAt.toISOString(), extra: true }]) {
      const response = await snooze(request("POST", `/api/reminders/${reminder.id}/snooze`, sent), context(reminder.id))
      expect(response.status).toBe(400)
    }
    expect(await stored(reminder.id)).toEqual(reminder)
  })

  test("a signed-in owner's notification snoozes their reminder", async () => {
    await subscribed(TEST_VISITOR, "phone")
    const reminder = await notified()
    const token = await signIn({ sub: "google-ada", email: "ada@example.com", name: "Ada", picture: null }, TEST_VISITOR)

    // The service worker's request carries the session cookie; the visitor id is a fresh one.
    const response = await snoozeFrom(reminder.id, reminder.dueAt, `${visitorCookie(OTHER_VISITOR)}; ${LOCAL_SESSION_COOKIE}=${token}`)

    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe("pending")
  })
})

describe("PUT and DELETE /api/reminders/:id/done", () => {
  test("Done marks it done; again, it keeps the first time", async () => {
    const reminder = await notified()

    const response = await markDone(reminder.id)
    expect(response.status).toBe(200)
    const first = await response.json()
    expect(first.done_at).toEqual(expect.any(String))
    expect(first.status).toBe("sent")

    const again = await (await markDone(reminder.id)).json()
    expect(again.done_at).toBe(first.done_at)
  })

  test("not done again clears it, and a repeat changes nothing", async () => {
    const reminder = await notified({ doneAt: fromNow(-MINUTE) })

    const response = await markUndone(reminder.id)
    expect(response.status).toBe(200)
    expect((await response.json()).done_at).toBeNull()
    expect((await (await markUndone(reminder.id)).json()).done_at).toBeNull()
  })

  test("a done reminder gets no notification: its message is skipped, and the cron schedules none", async () => {
    await subscribed(TEST_VISITOR, "phone")
    const later = await saveReminder({ title: "Gym", dueAt: fromNow(HOUR) })
    await markDone(later.id)
    expect(qstash.state.published).toEqual([])

    expect(await (await notify(qstashCall(later))).json()).toEqual({ outcome: "skipped" })
    expect(push.state.received).toEqual([])
    expect((await stored(later.id)).status).toBe("pending")

    await cron(new Request("http://ask.test/api/cron/schedule-notifications", { headers: { authorization: "Bearer fake-cron-secret" } }))
    expect(qstash.state.published).toEqual([])

    // Not done again, it's waiting for its time, and the cron schedules it.
    await markUndone(later.id)
    await cron(new Request("http://ask.test/api/cron/schedule-notifications", { headers: { authorization: "Bearer fake-cron-secret" } }))
    expect(qstash.state.published.map((message) => message.body.id)).toEqual([later.id])
  })
})

describe("someone else's reminder", () => {
  test("Snooze, Done and not done all find nothing, and change nothing", async () => {
    await subscribed(OTHER_VISITOR, "their phone")
    const theirs = await notified({ userId: OTHER_VISITOR })
    const theirsDone = await notified({ userId: OTHER_VISITOR, title: "Call Dad", doneAt: fromNow(-MINUTE) })

    expect((await snoozeFrom(theirs.id, theirs.dueAt)).status).toBe(404)
    expect((await markDone(theirs.id)).status).toBe(404)
    expect((await markUndone(theirsDone.id)).status).toBe(404)

    expect(await stored(theirs.id)).toEqual(theirs)
    expect(await stored(theirsDone.id)).toEqual(theirsDone)
    expect(qstash.state.published).toEqual([])
  })

  test("a malformed id or a request with no visitor finds nothing either", async () => {
    const reminder = await notified()

    expect((await snoozeFrom("not-an-id", reminder.dueAt)).status).toBe(404)
    expect((await markDone("not-an-id")).status).toBe(404)
    const noCookie = await done(request("PUT", `/api/reminders/${reminder.id}/done`, undefined, { cookie: null }), context(reminder.id))
    expect(noCookie.ok).toBe(false)
    expect(await stored(reminder.id)).toEqual(reminder)
  })
})
