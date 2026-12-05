import type { z } from "zod"

type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response }

function check<S extends z.ZodType>(schema: S, input: unknown): Parsed<z.output<S>> {
  const result = schema.safeParse(input)
  if (result.success) return { ok: true, data: result.data }
  const issues = result.error.issues.map((issue) => ({
    field: issue.code === "unrecognized_keys" ? issue.keys.join(", ") : issue.path.join(".") || null,
    message: issue.message,
  }))
  return { ok: false, response: Response.json({ error: "Invalid request", issues }, { status: 400 }) }
}

async function checkBody<S extends z.ZodType>(request: Request, schema: S): Promise<Parsed<z.output<S>>> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return { ok: false, response: Response.json({ error: "Send the request body as JSON" }, { status: 400 }) }
  }
  return check(schema, body)
}

const notFound = () => Response.json({ error: "Reminder not found" }, { status: 404 })

const conflict = (error: string) => Response.json({ error }, { status: 409 })

// A request Ask's own page made. The browser says where it came from in Sec-Fetch-Site; one that doesn't send it must
// send an Origin that is this site's. SameSite=Lax cookies already stay off other sites' requests: this is a second
// lock, for actions that can't be undone.
function fromThisSite(request: Request) {
  const site = request.headers.get("sec-fetch-site")
  if (site !== null) return site === "same-origin"
  return request.headers.get("origin") === new URL(request.url).origin
}

const notFromThisSite = () => Response.json({ error: "This can only be done from Ask itself" }, { status: 403 })

export { check, checkBody, conflict, fromThisSite, notFound, notFromThisSite }
