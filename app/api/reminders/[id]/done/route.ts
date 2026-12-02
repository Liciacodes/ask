import { notFound } from "@/lib/api"
import { findReminder, markDone } from "@/lib/reminder-store"
import { toJson } from "@/lib/reminders"
import { ownerFrom } from "@/lib/session"
import { noVisitor } from "@/lib/visitor"

// PUT marks a reminder done, from its notification's Done (public/sw.js) or its card; DELETE marks it not done.
// Both are safe to repeat.

type Context = RouteContext<"/api/reminders/[id]/done">

async function setDone(request: Request, ctx: Context, done: boolean) {
  const owner = await ownerFrom(request)
  if (!owner) return noVisitor()

  const { id } = await ctx.params
  const reminder = await findReminder(owner, id)
  if (!reminder) return notFound()

  const updated = await markDone(reminder, done)
  if (!updated) return notFound()
  return Response.json(toJson(updated))
}

export const PUT = (request: Request, ctx: Context) => setDone(request, ctx, true)
export const DELETE = (request: Request, ctx: Context) => setDone(request, ctx, false)
