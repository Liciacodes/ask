import type { ReminderJson } from "@/lib/reminders"

type DoneResult = { ok: true; reminder: ReminderJson } | { ok: false; problem: string }

// Marks a reminder done, or not done when it is: the reminder as it's saved, whatever a form shows.
async function toggleDone(reminder: ReminderJson): Promise<DoneResult> {
  try {
    const response = await fetch(`/api/reminders/${encodeURIComponent(reminder.id)}/done`, { method: reminder.done_at ? "DELETE" : "PUT" })
    const body = await response.json().catch(() => null)
    if (response.ok) return { ok: true, reminder: body as ReminderJson }
    return { ok: false, problem: "Ask couldn't change this reminder. Try again." }
  } catch {
    return { ok: false, problem: "Ask couldn't reach the server. Check your connection and try again." }
  }
}

export { toggleDone }
