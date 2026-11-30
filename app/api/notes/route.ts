import { remindersWithNotes } from "@/lib/reminder-store"
import { toJson } from "@/lib/reminders"
import { ownerFrom } from "@/lib/session"
import { noVisitor } from "@/lib/visitor"

// The owner's reminders that have a note, latest made first, without cancelled ones: the bar's Show notes.
export async function GET(request: Request) {
  const owner = await ownerFrom(request)
  if (!owner) return noVisitor()

  const reminders = await remindersWithNotes(owner)
  return Response.json({ reminders: reminders.map(toJson) })
}
