import { expect, test, type Page } from "@playwright/test"
import { bar, fakeMove, goHome, openForm, reminder, search, status, title } from "./helpers"

// Each time the form opens is a session of its own. A save or delete that finishes after its session ended still
// reaches the week, but never closes a form opened since.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const day = (page: Page, name: string) =>
  page.getByRole("list", { name: "Days this week" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) })
const thursday = (page: Page) => day(page, "Thursday 19 November")
const friday = (page: Page) => day(page, "Friday 20 November")

const dentist = reminder("Dentist", "2026-11-19T08:00:00.000Z")
const gym = reminder("Gym", "2026-11-20T17:00:00.000Z")

// A request held until the test lets it go.
function held() {
  let release = () => {}
  const until = new Promise<void>((resolve) => (release = resolve))
  return { until, release }
}

test("a save that finishes after its form closed doesn't close the form opened since, and still reaches the week", async ({ page }) => {
  const patch = held()
  await fakeMove(page, [dentist, gym], async (route, sent) => {
    await patch.until
    await route.fulfill({ json: { ...dentist, title: sent.title } })
  })
  await goHome(page, [dentist, gym])

  // Open the dentist, rename it, save, and close the bar while the save is on its way.
  await thursday(page).getByRole("option", { name: /^Dentist/ }).click()
  await title(page).fill("Dentist check-up")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  // Open the gym; then the dentist's save finishes.
  await friday(page).getByRole("option", { name: /^Gym/ }).click()
  await expect(title(page)).toHaveValue("Gym")
  patch.release()

  await expect(thursday(page).getByRole("option", { name: /^Dentist check-up/ })).toBeVisible()
  await expect(status(page)).toContainText("Changed Dentist check-up")
  // The gym's form is still open, as it was.
  await expect(bar(page)).toBeVisible()
  await expect(title(page)).toHaveValue("Gym")
})

test("a delete that finishes after its form closed doesn't close the form opened since, and the card still goes", async ({ page }) => {
  const remove = held()
  await page.route("**/api/reminders/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    await remove.until
    await route.fulfill({ status: 204 })
  })
  await goHome(page, [dentist, gym])

  await thursday(page).getByRole("option", { name: /^Dentist/ }).click()
  await bar(page).getByRole("button", { name: "Delete reminder" }).click()
  await bar(page).getByRole("button", { name: "Delete for good?" }).click()
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  await friday(page).getByRole("option", { name: /^Gym/ }).click()
  await expect(title(page)).toHaveValue("Gym")
  remove.release()

  await expect(thursday(page).getByRole("option")).toHaveCount(0)
  await expect(bar(page)).toBeVisible()
  await expect(title(page)).toHaveValue("Gym")
})

test("a new reminder saved after its form went back to the list doesn't close a new form, and fades into the week", async ({ page }) => {
  const save = held()
  await page.route("**/api/reminders", async (route) => {
    const sent = route.request().postDataJSON() as { title: string; due_at: string }
    await save.until
    await route.fulfill({ status: 201, json: reminder(sent.title, sent.due_at, { created_at: "2026-11-18T09:20:00.000Z" }) })
  })
  await goHome(page)

  await openForm(page)
  await title(page).fill("Buy milk")
  await page.keyboard.press("Enter")
  // Esc on a new reminder goes back to the list; then a new form opens.
  await page.keyboard.press("Escape")
  await search(page).fill("remind")
  await page.keyboard.press("Enter")
  await expect(title(page)).toHaveValue("")
  save.release()

  await expect(status(page)).toContainText("Saved Buy milk")
  await expect(bar(page)).toBeVisible()
  await expect(title(page)).toBeFocused()
})
