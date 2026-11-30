import { check } from "@/lib/api"
import { remindersDue } from "@/lib/reminder-store"
import { toJson, weekQuery } from "@/lib/reminders"
import { instantAt, weekRange } from "@/lib/time"
import { ownerFrom } from "@/lib/session"
import { noVisitor } from "@/lib/visitor"

// The owner's reminders for one week, Monday to Sunday on their clock: this week, or the week `date` is in.
export async function GET(request: Request) {
  const owner = await ownerFrom(request)
  if (!owner) return noVisitor()

  const params = new URL(request.url).searchParams
  const query = check(weekQuery, { timezone: params.get("timezone") ?? undefined, date: params.get("date") ?? undefined })
  if (!query.ok) return query.response

  const { timezone, date } = query.data
  // Noon is always inside its day, even on a day the clocks change.
  const { from, to } = weekRange(date ? instantAt(date, "12:00", timezone) : new Date(), timezone)
  const reminders = await remindersDue(owner, from, to)
  return Response.json({
    timezone,
    from: from.toISOString(),
    to: to.toISOString(),
    reminders: reminders.map(toJson),
  })
}
