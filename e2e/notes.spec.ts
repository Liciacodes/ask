import { expect, test, type Locator, type Page } from "@playwright/test"
import { fakeAgent, proposes, turn } from "./fake-agent"
import { bar, fakeMove, fakeSave, goHome, openForm, reminder, segment, status, title } from "./helpers"

// A note on a reminder, and a card opened from the week in the same form, to edit.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

// Wednesday 18 November, 10:20 in Lagos.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const day = (page: Page, name: string) =>
  page.getByRole("list", { name: "Days this week" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) })
const thursday = (page: Page) => day(page, "Thursday 19 November")
const note = (page: Page) => page.getByRole("textbox", { name: "Note" })
const category = (page: Page) => bar(page).getByRole("combobox", { name: "Category" })

const dentist = reminder("Dentist", "2026-11-19T08:00:00.000Z", { description: "Bring the forms" })
const dentistCard = (page: Page) => thursday(page).getByRole("option", { name: /^Dentist/ })

async function drag(page: Page, from: Locator, to: Locator) {
  const start = (await from.boundingBox())!
  const end = (await to.boundingBox())!
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width / 2, start.y + start.height / 2, { steps: 12 })
  await page.mouse.up()
}

test("the form's note is saved as the reminder's description", async ({ page }) => {
  const requests = await fakeSave(page)
  await goHome(page)
  await openForm(page)

  await title(page).fill("Dentist")
  await note(page).fill("Bring the forms")
  await title(page).press("Enter")

  await expect(status(page)).toContainText("Saved Dentist")
  expect(requests.map((sent) => sent.description)).toEqual(["Bring the forms"])
})

test("in the grid, a card with a note shows an icon that shows the note on hover, and its name has the whole note", async ({ page }) => {
  await goHome(page, [dentist])

  await expect(dentistCard(page)).toHaveAccessibleName("Dentist, 09:00, health, note: Bring the forms")
  await expect(dentistCard(page).locator("[data-note-icon]")).toBeVisible()
  await expect(dentistCard(page).locator("[data-note-icon]")).toHaveAttribute("title", "Bring the forms")
  await expect(dentistCard(page).locator("[data-note]")).toBeHidden()
})

test("on a phone, a card shows its note on one line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const long = reminder("Dentist", "2026-11-19T08:00:00.000Z", { description: "Bring the forms, the insurance card and the old X-rays from last year" })
  await goHome(page, [long])

  const line = dentistCard(page).locator("[data-note]")
  await expect(line).toBeVisible()
  await expect(line).toHaveCSS("white-space", "nowrap")
  await expect(line).toHaveCSS("text-overflow", "ellipsis")
  await expect(dentistCard(page).locator("[data-note-icon]")).toBeHidden()
})

test("the bar's card shows a note the AI added, under the date and time", async ({ page }) => {
  const input = { title: "Call Ada", description: "Ask about his trip", date: "2026-11-20", time: "18:00", category: "call" }
  await fakeAgent(page, turn(proposes("createReminder", input, { action: "create", reminder: { ...input, category: "call" } })))
  await goHome(page)
  await page.keyboard.press("ControlOrMeta+k")
  await page.keyboard.type("call ada friday at 6pm, ask about his trip")
  await page.keyboard.press("Enter")

  const card = bar(page).getByRole("region", { name: "New reminder" })
  await expect(card).toContainText("Ask about his trip")
  const text = (await card.textContent())!
  expect(text.indexOf("Ask about his trip")).toBeGreaterThan(text.indexOf("Friday"))
})

test("a click opens a card in the form, filled in, and Save changes saves what changed", async ({ page }) => {
  const requests = await fakeMove(page, [dentist])
  await goHome(page, [dentist])

  await dentistCard(page).click()

  await expect(bar(page)).toBeVisible()
  await expect(bar(page).getByText("Edit reminder")).toBeVisible()
  await expect(title(page)).toHaveValue("Dentist")
  await expect(note(page)).toHaveValue("Bring the forms")
  await expect(category(page)).toContainText("Health")
  await expect(bar(page).locator('input[name="date"]')).toHaveValue("2026-11-19")
  await expect(bar(page).locator('input[name="time"]')).toHaveValue("09:00")
  await expect(bar(page).getByRole("button", { name: "Save changes" })).toBeVisible()

  await title(page).fill("Dentist check-up")
  await title(page).press("Enter")

  await expect(status(page)).toHaveText("Changed Dentist check-up, now Thu 19 Nov, 09:00")
  await expect(thursday(page).getByRole("option", { name: /^Dentist check-up/ })).toHaveAttribute("data-newest", "")
  // The time didn't change, so it isn't sent.
  expect(requests).toEqual([{ id: dentist.id, title: "Dentist check-up", description: "Bring the forms", category: "health" }])
})

test("an edit sends the time only when the date or time fields changed, even for a time with seconds", async ({ page }) => {
  // Due at 09:00:30: the fields show 09:00, which isn't the same instant, but the person didn't change it.
  const withSeconds = reminder("Dentist", "2026-11-19T08:00:30.000Z", { category: "health" })
  const requests = await fakeMove(page, [withSeconds])
  await goHome(page, [withSeconds])

  await dentistCard(page).click()
  await title(page).fill("Dentist check-up")
  await title(page).press("Enter")
  await expect(status(page)).toContainText("Changed Dentist check-up")
  expect(requests).toEqual([{ id: withSeconds.id, title: "Dentist check-up", description: "", category: "health" }])

  // Changing the hour sends the new time.
  await thursday(page).getByRole("option", { name: /^Dentist check-up/ }).click()
  await segment(page, "Time", "hour").click()
  await page.keyboard.type("11")
  await title(page).press("Enter")
  await expect(status(page)).toContainText("now Thu 19 Nov, 11:00")
  expect(requests[1]).toMatchObject({ id: withSeconds.id, due_at: "2026-11-19T10:00:00.000Z", timezone: "Africa/Lagos" })
})

test("Enter opens a focused card, Esc closes it back to the card, and Space still picks it up", async ({ page }) => {
  await goHome(page, [dentist])
  await dentistCard(page).focus()

  await page.keyboard.press("Enter")
  await expect(title(page)).toHaveValue("Dentist")
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  await expect(dentistCard(page)).toBeFocused()

  await page.keyboard.press("Space")
  await expect(dentistCard(page)).toHaveAttribute("aria-selected", "true")
  await expect(bar(page)).toHaveCount(0)
})

test("a drag still moves a card, and doesn't open it", async ({ page }) => {
  const requests = await fakeMove(page, [dentist])
  await goHome(page, [dentist])

  await drag(page, dentistCard(page), day(page, "Friday 20 November"))

  await expect(day(page, "Friday 20 November").getByRole("option", { name: /^Dentist/ })).toBeVisible()
  expect(requests).toEqual([{ id: dentist.id, due_at: "2026-11-20T08:00:00.000Z" }])
  await expect(bar(page)).toHaveCount(0)
})

test("a sent reminder opens to be seen, not edited: no fields, no Delete, only Mark done", async ({ page }) => {
  const sent = reminder("Pay rent", "2026-11-18T08:00:00.000Z", { status: "sent", sent_at: "2026-11-18T08:00:01.000Z", description: "Bank transfer" })
  await goHome(page, [sent])

  const card = day(page, "Wednesday 18 November").getByRole("option")
  await expect(card).toHaveAccessibleDescription("Press Enter to open it.")
  await card.click()

  await expect(bar(page).getByText("Reminder", { exact: true })).toBeVisible()
  await expect(bar(page).getByText("Pay rent")).toBeVisible()
  await expect(bar(page).getByText("Bank transfer")).toBeVisible()
  await expect(bar(page).getByText("Sent", { exact: true })).toBeVisible()
  await expect(bar(page).getByRole("textbox")).toHaveCount(0)
  await expect(bar(page).getByRole("button", { name: "Delete reminder" })).toHaveCount(0)
  await expect(bar(page).getByRole("button", { name: "Mark done" })).toBeFocused()
  await expect(bar(page).getByRole("link", { name: /Add to Google Calendar/ })).toBeVisible()
})

test("Delete reminder asks once, then deletes for good: the bar closes and the status line says so", async ({ page }) => {
  const deletes: string[] = []
  await page.route("**/api/reminders/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    deletes.push(route.request().url().split("/").pop()!)
    await route.fulfill({ status: 204 })
  })
  await goHome(page, [dentist])
  await dentistCard(page).click()
  const remove = bar(page).getByRole("button", { name: "Delete reminder" })
  await expect(remove).toHaveCSS("background-color", "rgb(220, 38, 38)")
  await expect(remove).toHaveCSS("color", "rgb(255, 255, 255)")

  await remove.click()
  await expect(bar(page).getByRole("button", { name: "Delete for good?" })).toBeVisible()
  expect(deletes).toEqual([])
  await bar(page).getByRole("button", { name: "Delete for good?" }).click()

  await expect(status(page)).toHaveText("Deleted: Dentist")
  await expect(bar(page)).toHaveCount(0)
  await expect(thursday(page).getByRole("option")).toHaveCount(0)
  expect(deletes).toEqual([dentist.id])
})

test("a new reminder has no Delete button", async ({ page }) => {
  await goHome(page)
  await openForm(page)

  await expect(bar(page).getByRole("button", { name: "Delete reminder" })).toHaveCount(0)
})

test("a saved category counts as picked: editing the title never guesses it again", async ({ page }) => {
  const milk = reminder("Buy milk", "2026-11-19T08:00:00.000Z", { category: "food" })
  const requests = await fakeMove(page, [milk])
  await goHome(page, [milk])
  await thursday(page).getByRole("option").click()
  await expect(category(page)).toContainText("Food")

  // "Buy" alone would guess shopping.
  await title(page).fill("Buy oat milk")
  await expect(category(page)).toContainText("Food")
  await title(page).press("Enter")

  await expect(status(page)).toContainText("Changed Buy oat milk")
  expect(requests[0].category).toBe("food")
})
