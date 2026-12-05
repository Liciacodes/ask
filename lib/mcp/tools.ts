import type { CallToolResult, McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"
import type { Reminder } from "@/lib/generated/prisma/client"
import {
  createReminder,
  doneReminders,
  findReminder,
  latestTimeZone,
  markDone,
  remindersDue,
  upcomingReminders,
  updateReminder,
} from "@/lib/reminder-store"
import { reminderFields } from "@/lib/reminders"
import { isoInZone, localDateTime, localDays, weekRange } from "@/lib/time"

// The tools an AI assistant gets at /api/mcp (app/api/mcp/route.ts), for one person: `userId` comes from their token,
// and every tool reads and changes only that person's reminders. Each goes through the same code as the app
// (lib/reminder-store.ts), so saving schedules its notification and Done works as it does on a card. There's no delete.
//
// Input is checked against the app's own rules (lib/reminders.ts) before a tool runs, and a failed check reaches the
// assistant as "dueAt: Pick a time in the future". The assistant sends exact times: there's no model here and nothing
// reads natural language.

const INSTRUCTIONS = [
  "Ask is a reminder app. These tools read and change the signed-in person's reminders.",
  "Times are ISO 8601 with an offset, like 2026-12-08T09:00:00+01:00. Work out the exact time yourself from what the person says.",
  "A reminder belongs to an IANA timezone, like Africa/Lagos. Left out, it's the timezone of their latest reminder, or UTC when they have none.",
  "There's no delete: a reminder can be moved, renamed or marked done.",
].join(" ")

const LIST_LIMIT = 20
const MAX_LIST_LIMIT = 50

const NOT_FOUND = "No reminder with that id."

const { title, dueAt, timezone } = reminderFields

const idField = z.string().describe("The reminder's id, as list_reminders gives it.")
const textField = title.describe("What to be reminded of, like Call Dad. At most 200 characters.")
const dueField = dueAt.describe("When, as ISO 8601 with an offset, like 2026-12-08T09:00:00+01:00. Must be in the future.")
const zoneField = timezone
  .optional()
  .describe("The IANA timezone the reminder belongs to, like Africa/Lagos. Left out: the timezone of their latest reminder, or UTC.")

const said = (...lines: string[]): CallToolResult => ({ content: lines.map((line) => ({ type: "text", text: line })) })
const refused = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true })

// A tool's work, with anything unexpected turned into a plain message: the assistant never sees a stack trace or a
// database error, and the server logs it.
async function safely(tool: string, work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work()
  } catch (error) {
    console.error(`MCP tool ${tool} failed:`, error instanceof Error ? error.message : error)
    return refused("Something went wrong. Try again.")
  }
}

// A reminder as the assistant sees it: its times on its own timezone's clock, with the offset.
function shown(reminder: Reminder) {
  return {
    id: reminder.id,
    text: reminder.title,
    note: reminder.description,
    dueAt: isoInZone(reminder.dueAt, reminder.timezone),
    timezone: reminder.timezone,
    status: reminder.status,
    done: reminder.doneAt !== null,
    doneAt: reminder.doneAt ? isoInZone(reminder.doneAt, reminder.timezone) : null,
  }
}

const json = (value: unknown) => JSON.stringify(value, null, 2)

// "Call Dad" on 2026-12-08 at 09:00 (Africa/Lagos)
function described(reminder: Reminder) {
  const { date, time } = localDateTime(reminder.dueAt, reminder.timezone)
  return `"${reminder.title}" on ${date} at ${time} (${reminder.timezone})`
}

function registerTools(server: McpServer, userId: string) {
  const timeZoneFor = async (named?: string) => named ?? (await latestTimeZone(userId)) ?? "UTC"

  server.registerTool(
    "list_reminders",
    {
      title: "List reminders",
      description:
        "List the person's reminders. upcoming: still to come and not done, soonest first. today and this_week (Monday to Sunday): " +
        "everything due then, soonest first. done: marked done, latest first. Cancelled reminders are never listed.",
      inputSchema: z.strictObject({
        filter: z.enum(["upcoming", "today", "this_week", "done"], { error: "filter must be upcoming, today, this_week or done" }),
        limit: z
          .number({ error: `limit must be a whole number from 1 to ${MAX_LIST_LIMIT}` })
          .int(`limit must be a whole number from 1 to ${MAX_LIST_LIMIT}`)
          .min(1, `limit must be a whole number from 1 to ${MAX_LIST_LIMIT}`)
          .max(MAX_LIST_LIMIT, `limit must be at most ${MAX_LIST_LIMIT}`)
          .default(LIST_LIMIT)
          .describe(`How many to list, ${LIST_LIMIT} unless said, at most ${MAX_LIST_LIMIT}.`),
        timezone: zoneField.describe("The IANA timezone for today and this_week, like Africa/Lagos. Left out: the timezone of their latest reminder, or UTC."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ filter, limit, timezone }) =>
      safely("list_reminders", async () => {
        const now = new Date()
        let reminders: Reminder[]
        let when: string
        if (filter === "upcoming") {
          reminders = await upcomingReminders(userId, now, limit)
          when = "upcoming"
        } else if (filter === "done") {
          reminders = await doneReminders(userId, limit)
          when = "done"
        } else {
          const zoneName = await timeZoneFor(timezone)
          const today = localDateTime(now, zoneName).date
          const week = weekRange(now, zoneName)
          const { start, end } = filter === "today" ? localDays(today, today, zoneName) : { start: week.from, end: week.to }
          reminders = await remindersDue(userId, start, end, { limit })
          when = `${filter === "today" ? "today" : "this week"} (${zoneName})`
        }
        if (reminders.length === 0) return said(`No reminders ${when}.`)
        return said(`${reminders.length} ${reminders.length === 1 ? "reminder" : "reminders"} ${when}:`, json(reminders.map(shown)))
      })
  )

  server.registerTool(
    "create_reminder",
    {
      title: "Create a reminder",
      description: "Save a new reminder. Ask notifies the person at that time if they've turned reminders on.",
      inputSchema: z.strictObject({ text: textField, dueAt: dueField, timezone: zoneField }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ text, dueAt, timezone }) =>
      safely("create_reminder", async () => {
        const reminder = await createReminder(userId, { title: text, due_at: dueAt, timezone: await timeZoneFor(timezone) })
        return said(`Saved ${described(reminder)}.`, json(shown(reminder)))
      })
  )

  server.registerTool(
    "update_reminder",
    {
      title: "Change a reminder",
      description: "Rename or move a reminder. Send only what changes. Moving a reminder that was already sent to a time ahead makes it wait again.",
      inputSchema: z
        .strictObject({ id: idField, text: textField.optional(), dueAt: dueField.optional(), timezone: zoneField })
        .refine((changes) => changes.text !== undefined || changes.dueAt !== undefined || changes.timezone !== undefined, {
          message: "Send text, dueAt or timezone to change",
        }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ id, text, dueAt, timezone }) =>
      safely("update_reminder", async () => {
        const reminder = await findReminder(userId, id)
        if (!reminder) return refused(NOT_FOUND)
        const result = await updateReminder(reminder, { title: text, due_at: dueAt, timezone })
        // Only a status change can be refused, and these tools never send one.
        if (!result.ok) return refused(`This reminder is ${result.status}, so it can't change.`)
        return said(`Changed: ${described(result.reminder)}.`, json(shown(result.reminder)))
      })
  )

  server.registerTool(
    "complete_reminder",
    {
      title: "Mark a reminder done",
      description: "Mark a reminder done, as its Done button does. Safe to repeat: a reminder already done stays done from the first time.",
      inputSchema: z.strictObject({ id: idField }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id }) =>
      safely("complete_reminder", async () => {
        const reminder = await findReminder(userId, id)
        if (!reminder) return refused(NOT_FOUND)
        if (reminder.doneAt) {
          const { date, time } = localDateTime(reminder.doneAt, reminder.timezone)
          return said(`Already done: "${reminder.title}" was marked done on ${date} at ${time} (${reminder.timezone}).`, json(shown(reminder)))
        }
        const done = await markDone(reminder, true)
        if (!done) return refused(NOT_FOUND)
        return said(`Done: "${done.title}".`, json(shown(done)))
      })
  )
}

export { INSTRUCTIONS, LIST_LIMIT, MAX_LIST_LIMIT, NOT_FOUND, registerTools }
