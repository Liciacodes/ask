import { createECDH, randomBytes } from "node:crypto"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { DELETE as deleteAccount } from "@/app/api/account/route"
import { GET as me } from "@/app/api/auth/me/route"
import { POST as notify } from "@/app/api/notify/route"
import { createAccessToken, userForToken } from "@/lib/access-tokens"
import { db } from "@/lib/db"
import { LOCAL_SESSION_COOKIE, signIn } from "@/lib/session"
import { fakePushEndpoint, signLikeQStash, startFakePush, startFakeQStash } from "../../scripts/fake-notify.mjs"
import { OTHER_VISITOR, setUpTestDatabase, TEST_VISITOR, visitorCookie } from "./helpers"

// Delete account, against the test database and the fakes in scripts/fake-notify.mjs. Nothing reaches Google, QStash
// or a push service.

setUpTestDatabase()

let qstash: Awaited<ReturnType<typeof startFakeQStash>>
let push: Awaited<ReturnType<typeof startFakePush>>
beforeAll(async () => {
  qstash = await startFakeQStash()
  push = await startFakePush()
})
// Undefined if the database couldn't be reached and they never started.
afterAll(async () => {
  await qstash?.close()
  await push?.close()
})
beforeEach(() => {
  qstash.state.published.length = 0
  push.state.received.length = 0
  push.state.answers.clear()
})

const SITE = "http://localhost"
const HOUR = 3_600_000
const TODAY = new Date(new Date().toISOString().slice(0, 10))

// Someone signed in, with a reminder, a note on another, a browser's push subscription, today's question count and a
// personal access token.
async function person(visitor: string, sub: string, name: string) {
  const token = await signIn({ sub, email: `${sub}@example.com`, name, picture: null }, visitor)
  const user = await db.user.findUniqueOrThrow({ where: { googleSub: sub } })
  const ecdh = createECDH("prime256v1")
  ecdh.generateKeys()
  await db.reminder.create({ data: { userId: user.id, title: `${name}'s gym`, dueAt: new Date(Date.now() + HOUR), timezone: "Africa/Lagos" } })
  await db.reminder.create({
    data: { userId: user.id, title: `Call Dad`, description: `${name}'s note`, dueAt: new Date(Date.now() + 2 * HOUR), timezone: "Africa/Lagos" },
  })
  await db.pushSubscription.create({
    data: { ownerId: user.id, endpoint: fakePushEndpoint(sub), p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") },
  })
  await db.dailyUsage.create({ data: { day: TODAY, subject: user.id, questions: 3 } })
  const created = await createAccessToken(user.id, "Claude Code")
  if (!created.ok) throw new Error("Couldn't make a token")
  const cookie = `${visitorCookie(visitor)}; ${LOCAL_SESSION_COOKIE}=${token}`
  return { user, token, cookie, accessToken: created.token }
}

// The account menu's request, as the browser sends it from Ask's own page.
function deleteRequest(cookie: string | null, headers: Record<string, string> = { "sec-fetch-site": "same-origin", origin: SITE }) {
  return new Request(`${SITE}/api/account`, { method: "DELETE", headers: { ...(cookie !== null && { cookie }), ...headers } })
}

const rowsOf = async (userId: string) => ({
  user: await db.user.count({ where: { id: userId } }),
  reminders: await db.reminder.count({ where: { userId } }),
  subscriptions: await db.pushSubscription.count({ where: { ownerId: userId } }),
  usage: await db.dailyUsage.count({ where: { subject: userId } }),
  sessions: await db.session.count({ where: { userId } }),
  tokens: await db.personalAccessToken.count({ where: { userId } }),
})

describe("DELETE /api/account", () => {
  test("deletes everything of the signed-in person's, and nothing of anyone else's", async () => {
    const ada = await person(TEST_VISITOR, "google-ada", "Ada")
    const grace = await person(OTHER_VISITOR, "google-grace", "Grace")
    await db.dailyUsage.create({ data: { day: TODAY, subject: "site", modelCalls: 7 } })
    // A guest's reminder, on another browser: not the account's.
    const guest = "33333333-3333-4333-8333-333333333333"
    await db.reminder.create({ data: { userId: guest, title: "Buy milk", dueAt: new Date(Date.now() + HOUR), timezone: "Africa/Lagos" } })
    const graceBefore = await rowsOf(grace.user.id)

    const response = await deleteAccount(deleteRequest(ada.cookie))

    expect(response.status).toBe(204)
    expect(await rowsOf(ada.user.id)).toEqual({ user: 0, reminders: 0, subscriptions: 0, usage: 0, sessions: 0, tokens: 0 })
    expect(await rowsOf(grace.user.id)).toEqual(graceBefore)
    expect(graceBefore).toEqual({ user: 1, reminders: 2, subscriptions: 1, usage: 1, sessions: 1, tokens: 1 })
    expect(await db.reminder.count({ where: { userId: guest } })).toBe(1)
    expect((await db.dailyUsage.findFirstOrThrow({ where: { subject: "site" } })).modelCalls).toBe(7)
    // Ada's token no longer acts as anyone; Grace's still works.
    expect(await userForToken(ada.accessToken)).toBeNull()
    expect(await userForToken(grace.accessToken)).toBe(grace.user.id)
  })

  test("ends the session: its cookie is cleared, and the old token signs no one in", async () => {
    const ada = await person(TEST_VISITOR, "google-ada", "Ada")

    const response = await deleteAccount(deleteRequest(ada.cookie))

    const cleared = response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${LOCAL_SESSION_COOKIE}=`))
    expect(cleared).toMatch(/Max-Age=0/i)
    const after = await me(new Request(`${SITE}/api/auth/me`, { headers: { cookie: ada.cookie } }))
    expect(await after.json()).toEqual({ user: null })
  })

  test("a guest, or a request with no cookie at all, has no account to delete: 401, and nothing changes", async () => {
    const ada = await person(TEST_VISITOR, "google-ada", "Ada")
    const before = await rowsOf(ada.user.id)

    for (const cookie of [visitorCookie(OTHER_VISITOR), visitorCookie(TEST_VISITOR), null]) {
      expect((await deleteAccount(deleteRequest(cookie))).status).toBe(401)
    }
    // A session that has expired is signed out.
    await db.session.updateMany({ where: { userId: ada.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect((await deleteAccount(deleteRequest(ada.cookie))).status).toBe(401)
    expect(await rowsOf(ada.user.id)).toEqual(before)
  })

  test("from another site, or with nothing to say where it came from: 403, and nothing changes", async () => {
    const ada = await person(TEST_VISITOR, "google-ada", "Ada")
    const before = await rowsOf(ada.user.id)

    for (const headers of <Record<string, string>[]>[
      { "sec-fetch-site": "cross-site", origin: "https://evil.example" },
      { "sec-fetch-site": "same-site", origin: "https://other.localhost" },
      // An Origin of its own would do, but a browser that says cross-site is believed.
      { "sec-fetch-site": "cross-site", origin: SITE },
      { origin: "https://evil.example" },
      {},
    ]) {
      expect((await deleteAccount(deleteRequest(ada.cookie, headers))).status, JSON.stringify(headers)).toBe(403)
    }
    expect(await rowsOf(ada.user.id)).toEqual(before)

    // An older browser with no Sec-Fetch-Site, but this site's Origin, gets through.
    expect((await deleteAccount(deleteRequest(ada.cookie, { origin: SITE }))).status).toBe(204)
  })

  test("a reminder's message already waiting in QStash finds nothing at its time: no error, no push", async () => {
    const ada = await person(TEST_VISITOR, "google-ada", "Ada")
    const gym = await db.reminder.findFirstOrThrow({ where: { userId: ada.user.id, title: "Ada's gym" } })
    await deleteAccount(deleteRequest(ada.cookie))

    const url = `${process.env.ASK_SITE_URL}/api/notify`
    const body = JSON.stringify({ id: gym.id, due_at: gym.dueAt.toISOString() })
    const response = await notify(new Request(url, { method: "POST", headers: { "upstash-signature": signLikeQStash(body, url) }, body }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ outcome: "skipped" })
    expect(push.state.received).toEqual([])
  })
})
