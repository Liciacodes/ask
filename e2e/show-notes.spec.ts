import { expect, test, type Page } from "@playwright/test"
import { bar, command, commands, expectHighlighted, fakeWeeks, goHome, openBar, reminder, search, title, week } from "./helpers"

// Show notes: the reminders with a note, in the bar, to search and open. Add note opens the form at its Note field.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

// Wednesday 18 November, 10:20 in Lagos: this week is 16 to 22 November.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

// Latest made first, as the server sends them (tests/api/notes.test.ts checks the order and what's left out).
const dentist = reminder("Dentist", "2026-11-26T08:00:00.000Z", { description: "Bring the forms", category: "health", created_at: "2026-11-17T09:00:00.000Z" })
const callDad = reminder("Call Dad", "2026-12-03T17:30:00.000Z", {
  description: "Ask about the garden",
  status: "failed",
  category: "call",
  created_at: "2026-11-12T09:00:00.000Z",
})
const invoice = reminder("Invoice", "2026-11-16T08:00:00.000Z", {
  description: "Send the March invoice to Ada before the end of the day, with the receipts attached",
  status: "sent",
  sent_at: "2026-11-16T08:00:01.000Z",
  category: "work",
  created_at: "2026-11-10T09:00:00.000Z",
})

async function fakeNotes(page: Page, notes: typeof dentist[]) {
  await page.route("**/api/notes", (route) => route.fulfill({ json: { reminders: notes } }))
}

const notesSearch = (page: Page) => bar(page).getByRole("combobox", { name: "Search notes" })
// By role alone: while there's a search, the list is named for it.
const notes = (page: Page) => bar(page).getByRole("listbox").getByRole("option")
const note = (page: Page) => page.getByRole("textbox", { name: "Note" })
const hints = (page: Page) => page.locator("[aria-hidden] kbd").locator("xpath=..")
const day = (page: Page, name: string) =>
  page.getByRole("list", { name: "Days this week" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) })

async function openNotes(page: Page) {
  await openBar(page)
  await page.keyboard.type("show notes")
  await page.keyboard.press("Enter")
  await expect(notesSearch(page)).toBeFocused()
}

test("Show notes lists each reminder with a note, latest made first, with its date, time and the start of its note", async ({ page }) => {
  await fakeNotes(page, [dentist, callDad, invoice])
  await fakeWeeks(page, [dentist, callDad, invoice])
  await goHome(page, "already faked")

  await openNotes(page)

  await expect(notes(page)).toHaveCount(3)
  await expect(notes(page).nth(0)).toHaveAccessibleName("Dentist, Thu 26 Nov, 09:00, note: Bring the forms")
  await expect(notes(page).nth(1)).toHaveAccessibleName("Call Dad, Thu 3 Dec, 18:30, note: Ask about the garden")
  await expect(notes(page).nth(2)).toContainText("Invoice")
  await expect(notes(page).nth(2)).toContainText("Mon 16 Nov, 09:00")
  await expectHighlightedNote(page, 0)
  // The list starts right under the search: the empty "No notes match." takes no room.
  const field = (await notesSearch(page).boundingBox())!
  const first = (await notes(page).first().boundingBox())!
  expect(first.y - (field.y + field.height)).toBeLessThan(24)
  // A long note is cut with "…" on one line, never wrapped.
  const long = notes(page).nth(2).getByText(/^Send the March invoice/)
  await expect(long).toHaveCSS("text-overflow", "ellipsis")
  await expect(long).toHaveCSS("white-space", "nowrap")
})

async function expectHighlightedNote(page: Page, index: number) {
  await expect(notes(page).nth(index)).toHaveAttribute("aria-selected", "true")
  await expect(bar(page).getByRole("option", { selected: true })).toHaveCount(1)
}

test("typing finds a note by its title or its words, and the arrow keys move and wrap", async ({ page }) => {
  await fakeNotes(page, [dentist, callDad, invoice])
  await goHome(page)
  await openNotes(page)

  await page.keyboard.type("garden")
  await expect(notes(page)).toHaveCount(1)
  await expect(notes(page)).toContainText(["Call Dad"])

  await notesSearch(page).fill("invoice")
  await expect(notes(page)).toHaveCount(1)
  await expect(notes(page)).toContainText(["Invoice"])

  await notesSearch(page).fill("zzz")
  await expect(notes(page)).toHaveCount(0)
  await expect(bar(page).getByText("No notes match.")).toBeVisible()

  await notesSearch(page).fill("")
  await expect(notes(page)).toHaveCount(3)
  await page.keyboard.press("ArrowUp")
  await expectHighlightedNote(page, 2)
  await page.keyboard.press("ArrowDown")
  await expectHighlightedNote(page, 0)
  await page.keyboard.press("ArrowDown")
  await expectHighlightedNote(page, 1)
})

test("Escape clears the search first, then goes back to the menu", async ({ page }) => {
  await fakeNotes(page, [dentist])
  await goHome(page)
  await openNotes(page)
  await page.keyboard.type("dent")

  await page.keyboard.press("Escape")
  await expect(notesSearch(page)).toHaveValue("")

  // Back to the menu as it was left, Show notes still found.
  await page.keyboard.press("Escape")
  await expect(search(page)).toBeFocused()
  await expect(search(page)).toHaveValue("show notes")
  await expectHighlighted(page, command(page, "Show notes"))
  await expect(commands(page)).toHaveCount(1)
})

test("Enter on a note that can still change opens it in the form, in its own week", async ({ page }) => {
  await fakeNotes(page, [dentist, callDad])
  await fakeWeeks(page, [dentist, callDad])
  await goHome(page, "already faked")
  await openNotes(page)

  await page.keyboard.press("Enter")

  await expect(title(page)).toHaveValue("Dentist")
  await expect(note(page)).toHaveValue("Bring the forms")
  await expect(week(page)).toHaveAccessibleName(/^Week of 23\s*–\s*29 Nov$/)
  const card = day(page, "Thursday 26 November").getByRole("option")
  await expect(card).toContainText("Dentist")
  await expect(card).toHaveAttribute("data-newest", "")
})

test("a note that was sent or not sent can't change: choosing it closes the bar and shows its card, ringed, in its week", async ({ page }) => {
  await fakeNotes(page, [dentist, callDad])
  await fakeWeeks(page, [dentist, callDad])
  await goHome(page, "already faked")
  await openNotes(page)

  await notes(page).filter({ hasText: "Call Dad" }).click()

  await expect(bar(page)).toBeHidden()
  await expect(week(page)).toHaveAccessibleName(/^Week of 30 Nov\s*–\s*6 Dec$/)
  const card = day(page, "Thursday 3 December").getByRole("option")
  await expect(card).toContainText("Not sent")
  await expect(card).toHaveAttribute("data-newest", "")
})

test("with no notes yet it says so and offers Add note, which opens the form at its Note field", async ({ page }) => {
  await fakeNotes(page, [])
  await goHome(page)
  await openNotes(page)

  await expect(bar(page).getByText("No reminders have notes yet.")).toBeVisible()
  await expect(notes(page)).toHaveCount(1)
  await expect(notes(page)).toHaveAccessibleName("Add note")
  await expectHighlightedNote(page, 0)

  await page.keyboard.press("Enter")

  await expect(note(page)).toBeFocused()
  await expect(title(page)).toHaveValue("")
})

test("if the notes can't load, it says so", async ({ page }) => {
  await page.route("**/api/notes", (route) => route.fulfill({ status: 500, json: { error: "Database unavailable" } }))
  await goHome(page)
  await openNotes(page)

  await expect(bar(page).getByRole("alert")).toHaveText("Ask couldn't load your notes. Close the bar and try again.")
})

test("Add note in the menu opens the New reminder form at its Note field", async ({ page }) => {
  await goHome(page)
  await openBar(page)
  await page.keyboard.type("add note")
  await expectHighlighted(page, command(page, "Add note"))

  await page.keyboard.press("Enter")

  await expect(note(page)).toBeFocused()
  await expect(title(page)).toHaveValue("")
})

test("the bar's footer says what the keys do in the notes", async ({ page }) => {
  await fakeNotes(page, [dentist])
  await goHome(page)
  await openNotes(page)

  await expect(hints(page)).toHaveText(["↑↓move", "↵open", "escback"])
})
