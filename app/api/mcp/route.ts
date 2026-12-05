import { createMcpHandler } from "mcp-handler"
import { bearerToken, userForToken } from "@/lib/access-tokens"
import { INSTRUCTIONS, registerTools } from "@/lib/mcp/tools"

// Ask's MCP server, for AI assistants (Claude Code, Cursor, VS Code) over Streamable HTTP. Each request carries a
// personal access token in its Authorization header, made on Connect Ask to Claude (app/connect); the address never
// carries one. A missing, unknown or revoked token gets 401 before anything else runs.
//
// The server is built for each request, with the token's owner in every tool (lib/mcp/tools.ts): it's stateless, so
// that costs little, and no tool can reach another person's reminders. The 401 is Ask's own rather than mcp-handler's
// withMcpAuth, whose challenge sends clients looking for an OAuth server Ask doesn't have yet.

const handlerFor = (userId: string) =>
  createMcpHandler((server) => registerTools(server, userId), { serverInfo: { name: "ask", version: "1.0.0" }, instructions: INSTRUCTIONS })

function unauthorized(error: string, challenge: string) {
  return Response.json({ error }, { status: 401, headers: { "www-authenticate": challenge, "cache-control": "no-store" } })
}

async function handle(request: Request) {
  const token = bearerToken(request)
  if (!token) {
    return unauthorized("Send your Ask token as Authorization: Bearer <token>. Make one on Connect Ask to Claude.", 'Bearer realm="ask"')
  }
  const userId = await userForToken(token)
  if (!userId) {
    return unauthorized(
      "This token isn't valid. It may have been revoked: make a new one on Connect Ask to Claude.",
      'Bearer realm="ask", error="invalid_token"'
    )
  }
  return handlerFor(userId)(request)
}

export { handle as DELETE, handle as GET, handle as POST }
