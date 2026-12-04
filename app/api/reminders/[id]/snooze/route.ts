import { checkBody, conflict, notFound } from "@/lib/api"
import { findReminder, snoozeReminder } from "@/lib/reminder-store"
import { snoozeRequest, toJson } from "@/lib/reminders"
import { ownerFrom } from "@/lib/session"
import { noVisitor } from "@/lib/visitor"

// A notification's "Snooze 10 min", from the service worker (public/sw.js), with the owner's cookie. Safe to repeat:
// a reminder already snoozed or moved since that notification comes back as it is, unchanged.

type Context = RouteContext<"/api/reminders/[id]/snooze">

export async function POST(request: Request, ctx: Context) {
  const owner = await ownerFrom(request)
  if (!owner) return noVisitor()

  const { id } = await ctx.params
  const reminder = await findReminder(owner, id)
  if (!reminder) return notFound()

  const body = await checkBody(request, snoozeRequest)
  if (!body.ok) return body.response

  const result = await snoozeReminder(reminder, body.data.due_at)
  if (!result.ok) return result.reason === "gone" ? notFound() : conflict("This reminder is cancelled, so it can't be snoozed")
  return Response.json(toJson(result.reminder))
}
