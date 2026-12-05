import { createHash } from "node:crypto"
import { describe, expect, test } from "vitest"
import { DELETE as revoke } from "@/app/api/tokens/[id]/route"
import { GET as list, POST as create } from "@/app/api/tokens/route"
import { userForToken } from "@/lib/access-tokens"
import { db } from "@/lib/db"
import { LOCAL_SESSION_COOKIE, signIn } from "@/lib/session"
import { context, OTHER_VISITOR, setUpTestDatabase, TEST_VISITOR, visitorCookie } from "./helpers"

// Personal access tokens, made and revoked on Connect Ask to Claude, against the test database.

setUpTestDatabase()

const SITE = "http://localhost"
const SAME_SITE = { "sec-fetch-site": "same-origin", origin: SITE }

async function person(visitor: string, sub: string) {
  const session = await signIn({ sub, email: `${sub}@example.com`, name: sub, picture: null }, visitor)
  const user = await db.user.findUniqueOrThrow({ where: { googleSub: sub } })
  return { user, cookie: `${visitorCookie(visitor)}; ${LOCAL_SESSION_COOKIE}=${session}` }
}

function call(method: string, path: string, cookie: string | null, body?: unknown, headers: Record<string, string> = SAME_SITE) {
  return new Request(`${SITE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie !== null && { cookie }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const makeToken = async (cookie: string, name = "Claude Code") => (await create(call("POST", "/api/tokens", cookie, { name }))).json()
const listed = async (cookie: string) => (await (await list(call("GET", "/api/tokens", cookie))).json()).tokens
const revokeToken = (cookie: string | null, id: string, headers?: Record<string, string>) =>
  revoke(call("DELETE", `/api/tokens/${id}`, cookie, undefined, headers), context(id))

describe("POST /api/tokens", () => {
  test("makes a token, answers with it once, and keeps only its hash and a short prefix", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")

    const response = await create(call("POST", "/api/tokens", ada.cookie, { name: "  Claude Code  " }))

    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.token).toMatch(/^ask_pat_[A-Za-z0-9_-]{43}$/)
    expect(body).toMatchObject({ name: "Claude Code", prefix: body.token.slice(0, 12), last_used_at: null })
    expect(Object.keys(body).sort()).toEqual(["created_at", "id", "last_used_at", "name", "prefix", "token"])

    const row = await db.personalAccessToken.findUniqueOrThrow({ where: { id: body.id } })
    expect(row.userId).toBe(ada.user.id)
    expect(row.tokenHash).toBe(createHash("sha256").update(body.token).digest("hex"))
    expect(JSON.stringify(row)).not.toContain(body.token)
    expect(await userForToken(body.token)).toBe(ada.user.id)
  })

  test("each token is different", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const first = await makeToken(ada.cookie)
    const second = await makeToken(ada.cookie)
    expect(first.token).not.toBe(second.token)
  })

  test("a name that's missing, empty or too long gets 400, and nothing is made", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    for (const body of [{}, { name: "   " }, { name: "x".repeat(61) }, { name: "Claude", scope: "all" }]) {
      expect((await create(call("POST", "/api/tokens", ada.cookie, body))).status, JSON.stringify(body)).toBe(400)
    }
    expect(await db.personalAccessToken.count()).toBe(0)
  })

  test("at most 10 working tokens: the 11th gets 409, and revoking one makes room", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const made = []
    for (let i = 0; i < 10; i++) made.push(await makeToken(ada.cookie, `Token ${i}`))

    const eleventh = await create(call("POST", "/api/tokens", ada.cookie, { name: "One more" }))
    expect(eleventh.status).toBe(409)
    expect((await eleventh.json()).error).toBe("You have 10 tokens. Revoke one first.")

    await revokeToken(ada.cookie, made[0].id)
    expect((await create(call("POST", "/api/tokens", ada.cookie, { name: "One more" }))).status).toBe(201)
  })

  test("a guest, or no cookie at all, gets 401", async () => {
    for (const cookie of [visitorCookie(TEST_VISITOR), null]) {
      expect((await create(call("POST", "/api/tokens", cookie, { name: "Claude Code" }))).status).toBe(401)
    }
    expect(await db.personalAccessToken.count()).toBe(0)
  })

  test("from another site: 403, and nothing is made", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    for (const headers of <Record<string, string>[]>[{ "sec-fetch-site": "cross-site", origin: "https://evil.example" }, {}]) {
      expect((await create(call("POST", "/api/tokens", ada.cookie, { name: "Claude Code" }, headers))).status).toBe(403)
    }
    expect(await db.personalAccessToken.count()).toBe(0)
  })
})

describe("GET /api/tokens", () => {
  test("lists only your own working tokens, newest first, never the token or its hash", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const grace = await person(OTHER_VISITOR, "google-grace")
    const older = await makeToken(ada.cookie, "Cursor")
    const newer = await makeToken(ada.cookie, "Claude Code")
    await makeToken(grace.cookie, "Grace's")

    const tokens = await listed(ada.cookie)

    expect(tokens.map((token: { name: string }) => token.name)).toEqual(["Claude Code", "Cursor"])
    expect(tokens[0]).toEqual({ id: newer.id, name: "Claude Code", prefix: newer.prefix, created_at: newer.created_at, last_used_at: null })
    const text = JSON.stringify(tokens)
    expect(text).not.toContain(older.token)
    expect(text).not.toContain(newer.token)
    expect(text).not.toMatch(/hash/i)
  })

  test("shows when a token was last used", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const made = await makeToken(ada.cookie)
    const before = Date.now()
    await userForToken(made.token)

    const [token] = await listed(ada.cookie)
    expect(new Date(token.last_used_at).getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  test("a guest, or no cookie at all, gets 401", async () => {
    for (const cookie of [visitorCookie(TEST_VISITOR), null]) {
      expect((await list(call("GET", "/api/tokens", cookie))).status).toBe(401)
    }
  })
})

describe("DELETE /api/tokens/:id", () => {
  test("revokes: the token stops working at once and leaves the list, and revoking again is safe", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const kept = await makeToken(ada.cookie, "Cursor")
    const made = await makeToken(ada.cookie)

    expect((await revokeToken(ada.cookie, made.id)).status).toBe(204)
    expect(await userForToken(made.token)).toBeNull()
    expect((await listed(ada.cookie)).map((token: { id: string }) => token.id)).toEqual([kept.id])
    expect((await db.personalAccessToken.findUniqueOrThrow({ where: { id: made.id } })).revokedAt).not.toBeNull()

    expect((await revokeToken(ada.cookie, made.id)).status).toBe(204)
    expect(await userForToken(kept.token)).toBe(ada.user.id)
  })

  test("someone else's token, an unknown id and a malformed id are all 404, and nothing changes", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const grace = await person(OTHER_VISITOR, "google-grace")
    const graces = await makeToken(grace.cookie)

    for (const id of [graces.id, "33333333-3333-4333-8333-333333333333", "not-an-id"]) {
      const response = await revokeToken(ada.cookie, id)
      expect(response.status, id).toBe(404)
      expect(await response.json()).toEqual({ error: "Token not found" })
    }
    expect(await userForToken(graces.token)).toBe(grace.user.id)
  })

  test("a guest gets 401, and another site gets 403", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const made = await makeToken(ada.cookie)

    expect((await revokeToken(visitorCookie(TEST_VISITOR), made.id)).status).toBe(401)
    expect((await revokeToken(null, made.id)).status).toBe(401)
    expect((await revokeToken(ada.cookie, made.id, { "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status).toBe(403)
    expect(await userForToken(made.token)).toBe(ada.user.id)
  })
})

describe("userForToken", () => {
  test("refuses a malformed, unknown or near-miss token", async () => {
    const ada = await person(TEST_VISITOR, "google-ada")
    const made = await makeToken(ada.cookie)
    const lastChar = made.token.at(-1) === "A" ? "B" : "A"
    for (const token of ["", "ask_pat_", made.token.slice(8), `${made.token}x`, made.token.slice(0, -1) + lastChar, `ask_pat_${"A".repeat(43)}`]) {
      expect(await userForToken(token), token).toBeNull()
    }
  })
})
