import { z } from "zod"
import { guessCategory } from "@/lib/categories"
import { db } from "@/lib/db"
import type { Reminder } from "@/lib/generated/prisma/client"
import { scheduleIfDue } from "@/lib/notifications/schedule"
import type { newReminder, reminderChanges } from "@/lib/reminders"

// Every read and write of reminders, shared by the API routes and the agent. Input arrives already checked
// against the schemas in lib/reminders.ts; these functions own the rules that need the database.

type NewReminder = z.output<typeof newReminder>
type ReminderChanges = z.output<typeof reminderChanges>

// Saving a reminder also asks for its notification, when one is due within 7 days and its owner has turned
// reminders on (lib/notifications/schedule.ts). That never fails the save.
async function createReminder(userId: string, { title, description, due_at, timezone, category }: NewReminder) {
  const reminder = await db.reminder.create({ data: { userId, title, description, dueAt: due_at, timezone, category: category ?? guessCategory(title) } })
  await scheduleIfDue(reminder)
  return reminder
}

// A malformed id finds nothing, the same as an id that doesn't exist or belongs to someone else.
async function findReminder(userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null
  return db.reminder.findFirst({ where: { id, userId } })
}

type Updated = { ok: true; reminder: Reminder } | { ok: false; reason: "status-locked"; status: Reminder["status"] }

// `reminder` comes from findReminder, so it already belongs to the user.
async function updateReminder(reminder: Reminder, { title, description, due_at, timezone, status, category }: ReminderChanges): Promise<Updated> {
  // Sent and failed belong to the sender: only pending and cancelled reminders can change status.
  if (status && reminder.status !== "pending" && reminder.status !== "cancelled") {
    return { ok: false, reason: "status-locked", status: reminder.status }
  }
  // A reminder that was sent, or couldn't be, and is moved to a time still ahead is waiting again: it's pending,
  // and gets a notification at its new time.
  const reopens =
    (reminder.status === "sent" || reminder.status === "failed") &&
    due_at !== undefined &&
    due_at.getTime() !== reminder.dueAt.getTime() &&
    due_at.getTime() > Date.now()
  const updated = await db.reminder.update({
    where: { id: reminder.id },
    data: { title, description, dueAt: due_at, timezone, status, category, ...(reopens && { status: "pending", sentAt: null, doneAt: null }) },
  })
  await scheduleIfDue(updated)
  return { ok: true, reminder: updated }
}

const SNOOZE_MS = 10 * 60_000

type Snoozed = { ok: true; reminder: Reminder; snoozed: boolean } | { ok: false; reason: "cancelled" | "gone" }

// A notification's Snooze: the reminder comes back 10 minutes from now, waiting and not done, with a notification of
// its own, scheduled like a new reminder's. `wasDueAt` is the time the notification was for. The move only happens
// while the reminder is still due then, checked in the same UPDATE, so a second tap, a retried request or two at once
// snooze it once; the others get it as it already is.
async function snoozeReminder(reminder: Reminder, wasDueAt: Date, now = new Date()): Promise<Snoozed> {
  const { count } = await db.reminder.updateMany({
    where: { id: reminder.id, userId: reminder.userId, dueAt: wasDueAt, status: { not: "cancelled" } },
    data: { dueAt: new Date(now.getTime() + SNOOZE_MS), status: "pending", sentAt: null, doneAt: null },
  })
  const current = await db.reminder.findFirst({ where: { id: reminder.id, userId: reminder.userId } })
  if (!current) return { ok: false, reason: "gone" }
  if (count === 0) return current.status === "cancelled" ? { ok: false, reason: "cancelled" } : { ok: true, reminder: current, snoozed: false }
  await scheduleIfDue(current)
  return { ok: true, reminder: current, snoozed: true }
}

// Done, from a notification or the card; or not done again. Marking it done twice keeps the first time.
async function markDone(reminder: Reminder, done: boolean) {
  await db.reminder.updateMany({
    where: { id: reminder.id, userId: reminder.userId, ...(done && { doneAt: null }) },
    data: { doneAt: done ? new Date() : null },
  })
  return db.reminder.findFirst({ where: { id: reminder.id, userId: reminder.userId } })
}

async function deleteReminder(userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return false
  const { count } = await db.reminder.deleteMany({ where: { id, userId } })
  return count > 0
}

// Reminders due from `from` up to, not including, `to`, soonest first. Cancelled ones are left out unless asked for.
function remindersDue(userId: string, from: Date, to: Date, { includeCancelled = false, limit }: { includeCancelled?: boolean; limit?: number } = {}) {
  return db.reminder.findMany({
    where: { userId, ...(!includeCancelled && { status: { not: "cancelled" } }), dueAt: { gte: from, lt: to } },
    orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
    take: limit,
  })
}

// Reminders still to come: waiting, not done, due after `now`, soonest first.
function upcomingReminders(userId: string, now: Date, limit: number) {
  return db.reminder.findMany({
    where: { userId, status: "pending", doneAt: null, dueAt: { gt: now } },
    orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
    take: limit,
  })
}

// Reminders marked done, latest done first. Cancelled ones are left out, as everywhere else.
function doneReminders(userId: string, limit: number) {
  return db.reminder.findMany({
    where: { userId, doneAt: { not: null }, status: { not: "cancelled" } },
    orderBy: [{ doneAt: "desc" }, { id: "asc" }],
    take: limit,
  })
}

// The timezone of the owner's latest reminder, for an MCP call that doesn't name one; null when they have none.
async function latestTimeZone(userId: string) {
  const latest = await db.reminder.findFirst({ where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: { timezone: true } })
  return latest?.timezone ?? null
}

// The owner's reminders with a note, latest made first, for the bar's Show notes. Cancelled ones are left out: the
// week doesn't show them, so choosing one couldn't open it.
function remindersWithNotes(userId: string, limit = 100) {
  return db.reminder.findMany({
    where: { userId, description: { not: null }, status: { not: "cancelled" } },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: limit,
  })
}

export {
  createReminder,
  deleteReminder,
  doneReminders,
  findReminder,
  latestTimeZone,
  markDone,
  remindersDue,
  remindersWithNotes,
  snoozeReminder,
  SNOOZE_MS,
  upcomingReminders,
  updateReminder,
}
