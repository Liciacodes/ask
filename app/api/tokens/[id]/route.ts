import { revokeAccessToken } from "@/lib/access-tokens"
import { fromThisSite, notFromThisSite } from "@/lib/api"
import { userFrom } from "@/lib/session"

type Context = RouteContext<"/api/tokens/[id]">

// Revokes a token: whatever uses it is refused from its next request. Safe to repeat. Someone else's token is not
// found, the same as one that doesn't exist.
export async function DELETE(request: Request, ctx: Context) {
  if (!fromThisSite(request)) return notFromThisSite()
  const user = await userFrom(request)
  if (!user) return Response.json({ error: "Sign in to connect Ask to an assistant" }, { status: 401 })

  const { id } = await ctx.params
  if (!(await revokeAccessToken(user.id, id))) return Response.json({ error: "Token not found" }, { status: 404 })
  return new Response(null, { status: 204 })
}
