import { describe, expect, test } from "vitest"
import { GET } from "@/app/api/notes/route"
import { OTHER_VISITOR, request, saveReminder, setUpTestDatabase } from "./helpers"

setUpTestDatabase()

const notes = (cookie?: string | null) => GET(request("GET", "/api/notes", undefined, cookie === undefined ? {} : { cookie }))
const at = (minutes: number) => new Date(Date.UTC(2026, 10, 20, 9, minutes))

describe("GET /api/notes", () => {
  test("lists the owner's reminders with a note, latest made first, without cancelled ones or anyone else's", async () => {
    const older = await saveReminder({ title: "Dentist", description: "Bring the forms", createdAt: at(1) })
    const newest = await saveReminder({ title: "Call Dad", description: "Ask about the trip", createdAt: at(3), status: "sent" })
    const middle = await saveReminder({ title: "Gym", description: "Leg day", createdAt: at(2), status: "failed" })
    await saveReminder({ title: "No note", createdAt: at(4) })
    await saveReminder({ title: "Cancelled", description: "Never mind", createdAt: at(5), status: "cancelled" })
    await saveReminder({ title: "Someone else's", description: "Not yours", createdAt: at(6), userId: OTHER_VISITOR })

    const response = await notes()

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.reminders.map((r: { id: string }) => r.id)).toEqual([newest.id, middle.id, older.id])
    expect(body.reminders[0]).toMatchObject({ title: "Call Dad", description: "Ask about the trip", timezone: "Africa/Lagos" })
  })

  test("with no notes, an empty list", async () => {
    await saveReminder({ title: "No note" })

    expect(await (await notes()).json()).toEqual({ reminders: [] })
  })

  test("without a visitor id, nothing", async () => {
    expect((await notes(null)).status).toBe(401)
  })
})
