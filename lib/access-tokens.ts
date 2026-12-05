import { createHash, randomBytes } from "node:crypto"
import { z } from "zod"
import { db } from "@/lib/db"
import type { PersonalAccessToken } from "@/lib/generated/prisma/client"

// Personal access tokens, for an AI assistant to call /api/mcp as a signed-in person. Made and revoked on Connect Ask
// to Claude (app/connect). The token is shown once, when it's made: like a session's, only its SHA-256 is kept, so the
// table alone can't act as anyone. Revoking keeps the row, with revoked_at set, and the token stops working at once.

const TOKEN_PREFIX = "ask_pat_"
// ask_pat_ and 32 random bytes in base64url, which is always 43 characters.
const TOKEN = /^ask_pat_[A-Za-z0-9_-]{43}$/
// What the list shows of each token: ask_pat_ and its next 4 characters.
const SHOWN_LENGTH = TOKEN_PREFIX.length + 4
// Enough for each assistant someone uses; more is more to lose track of.
const MAX_ACTIVE_TOKENS = 10

const sha256 = (token: string) => createHash("sha256").update(token).digest("hex")

const newToken = z.strictObject({
  name: z
    .string({ error: "Name the token, like Claude Code" })
    .trim()
    .min(1, "Name the token, like Claude Code")
    .max(60, "Keep the name under 60 characters"),
})

type Created = { ok: true; token: string; record: PersonalAccessToken } | { ok: false; reason: "too-many" }

// Makes a token for `userId`. The whole token is returned here and never again.
async function createAccessToken(userId: string, name: string): Promise<Created> {
  const active = await db.personalAccessToken.count({ where: { userId, revokedAt: null } })
  if (active >= MAX_ACTIVE_TOKENS) return { ok: false, reason: "too-many" }
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url")
  const record = await db.personalAccessToken.create({
    data: { userId, name, tokenHash: sha256(token), prefix: token.slice(0, SHOWN_LENGTH) },
  })
  return { ok: true, token, record }
}

// The tokens still working, newest first.
function listAccessTokens(userId: string) {
  return db.personalAccessToken.findMany({ where: { userId, revokedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] })
}

// Revokes one of `userId`'s tokens. Safe to repeat: an already revoked token of theirs is still found. A malformed id,
// or someone else's, finds nothing.
async function revokeAccessToken(userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return false
  const token = await db.personalAccessToken.findFirst({ where: { id, userId }, select: { id: true } })
  if (!token) return false
  await db.personalAccessToken.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } })
  return true
}

// The bearer token in the Authorization header, the only place Ask reads one from: never the address, which ends up in
// logs and history.
function bearerToken(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer +(\S+) *$/i)
  return match?.[1]
}

// Whose token this is, or null when it's malformed, unknown or revoked. Finding it and noting its use are one UPDATE,
// so a token revoked a moment ago is already refused.
async function userForToken(token: string) {
  if (!TOKEN.test(token)) return null
  const [found] = await db.personalAccessToken.updateManyAndReturn({
    where: { tokenHash: sha256(token), revokedAt: null },
    data: { lastUsedAt: new Date() },
    select: { userId: true },
  })
  return found?.userId ?? null
}

// What the page sees of a token: never the token or its hash.
function tokenJson(token: PersonalAccessToken) {
  return {
    id: token.id,
    name: token.name,
    prefix: token.prefix,
    created_at: token.createdAt.toISOString(),
    last_used_at: token.lastUsedAt?.toISOString() ?? null,
  }
}

type AccessTokenJson = ReturnType<typeof tokenJson>

export {
  bearerToken,
  createAccessToken,
  listAccessTokens,
  MAX_ACTIVE_TOKENS,
  newToken,
  revokeAccessToken,
  TOKEN_PREFIX,
  tokenJson,
  userForToken,
  type AccessTokenJson,
}
