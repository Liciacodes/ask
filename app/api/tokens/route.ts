import { createAccessToken, listAccessTokens, MAX_ACTIVE_TOKENS, newToken, tokenJson } from "@/lib/access-tokens"
import { checkBody, conflict, fromThisSite, notFromThisSite } from "@/lib/api"
import { userFrom } from "@/lib/session"

// Personal access tokens, for Connect Ask to Claude (app/connect). Only for someone signed in: a guest has no account
// for an assistant to act as. Making one needs a request from Ask's own page, like Delete account.

const signInFirst = () => Response.json({ error: "Sign in to connect Ask to an assistant" }, { status: 401 })

export async function GET(request: Request) {
  const user = await userFrom(request)
  if (!user) return signInFirst()
  return Response.json({ tokens: (await listAccessTokens(user.id)).map(tokenJson) })
}

// Answers with the whole token, the only time anyone sees it.
export async function POST(request: Request) {
  if (!fromThisSite(request)) return notFromThisSite()
  const user = await userFrom(request)
  if (!user) return signInFirst()

  const body = await checkBody(request, newToken)
  if (!body.ok) return body.response

  const created = await createAccessToken(user.id, body.data.name)
  if (!created.ok) return conflict(`You have ${MAX_ACTIVE_TOKENS} tokens. Revoke one first.`)
  return Response.json({ token: created.token, ...tokenJson(created.record) }, { status: 201 })
}
