import { describe, expect, test } from "vitest"
import { GET } from "@/app/api/week/route"
import { weekRange } from "@/lib/time"
import { request, saveReminder, setUpTestDatabase } from "./helpers"

setUpTestDatabase()

const week = (timezone?: string) =>
  GET(request("GET", timezone === undefined ? "/api/week" : `/api/week?timezone=${encodeURIComponent(timezone)}`))

const later = (date: Date, ms: number) => new Date(date.getTime() + ms)
const hour = 3_600_000

describe("GET /api/week", () => {
  test("lists this week's reminders soonest first, leaving out cancelled ones, other weeks and other users", async () => {
    const { from, to } = weekRange(new Date(), "Africa/Lagos")
    const lastMoment = await saveReminder({ title: "Last moment", dueAt: later(to, -1) })
    const firstMoment = await saveReminder({ title: "First moment", dueAt: from })
    const sent = await saveReminder({ title: "Sent", dueAt: later(from, 2 * hour), status: "sent" })
    await saveReminder({ title: "Last week", dueAt: later(from, -1) })
    await saveReminder({ title: "Next week", dueAt: to })
    await saveReminder({ title: "Cancelled", dueAt: later(from, hour), status: "cancelled" })
    await saveReminder({ title: "Someone else's", dueAt: later(from, 3 * hour), userId: "someone-else" })

    const response = await week("Africa/Lagos")

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ timezone: "Africa/Lagos", from: from.toISOString(), to: to.toISOString() })
    expect(body.reminders.map((r: { id: string }) => r.id)).toEqual([firstMoment.id, sent.id, lastMoment.id])
  })

  test("answers with the standard timezone name", async () => {
    const body = await (await week("africa/lagos")).json()

    expect(body.timezone).toBe("Africa/Lagos")
  })

  test.each([
    ["a missing timezone", undefined, "Add a timezone, like Africa/Lagos"],
    ["an unknown timezone", "Mars/Olympus", "Unknown timezone. Use a name like Africa/Lagos"],
  ])("refuses %s", async (_case, timezone, message) => {
    const response = await week(timezone)

    expect(response.status).toBe(400)
    expect((await response.json()).issues).toEqual([{ field: "timezone", message }])
  })
})

describe("GET /api/week?date=, for any week", () => {
  const weekOf = (date: string, cookie?: string) =>
    GET(request("GET", `/api/week?timezone=Africa/Lagos&date=${date}`, undefined, cookie === undefined ? {} : { cookie }))
  const nextYear = new Date().getUTCFullYear() + 1

  test("answers with the week that date is in, Monday to Sunday on the person's clock", async () => {
    // Wednesday 10 March: the week runs from Monday 8 March to Monday 15 March, Lagos time.
    const monday = new Date(`${nextYear}-03-07T23:00:00Z`)
    const sunday = await saveReminder({ title: "Sunday night", dueAt: new Date(`${nextYear}-03-14T22:30:00Z`) })
    const mondayFirst = await saveReminder({ title: "Monday first thing", dueAt: monday })
    await saveReminder({ title: "The Sunday before", dueAt: new Date(`${nextYear}-03-07T22:59:00Z`) })
    await saveReminder({ title: "The Monday after", dueAt: new Date(`${nextYear}-03-14T23:00:00Z`) })
    await saveReminder({ title: "Someone else's", dueAt: new Date(`${nextYear}-03-10T09:00:00Z`), userId: "someone-else" })

    const body = await (await weekOf(`${nextYear}-03-10`)).json()

    expect(body).toMatchObject({ from: monday.toISOString(), to: new Date(`${nextYear}-03-14T23:00:00Z`).toISOString() })
    expect(body.reminders.map((r: { id: string }) => r.id)).toEqual([mondayFirst.id, sunday.id])
  })

  test("any day of a week gives the same week", async () => {
    const monday = await (await weekOf(`${nextYear}-03-08`)).json()
    const sunday = await (await weekOf(`${nextYear}-03-14`)).json()

    expect(sunday.from).toBe(monday.from)
    expect(sunday.to).toBe(monday.to)
  })

  test.each([
    ["not a date", "next-week", "Use a date like 2026-11-30"],
    ["a day that doesn't exist", `${nextYear}-02-30`, "Use a date like 2026-11-30"],
    ["a week too far ahead", `${nextYear + 10}-03-10`, "Pick a week within 5 years of now"],
    ["a week too far back", "1999-03-10", "Pick a week within 5 years of now"],
  ])("refuses %s", async (_case, date, message) => {
    const response = await weekOf(date)

    expect(response.status).toBe(400)
    expect((await response.json()).issues).toEqual([{ field: "date", message }])
  })
})
