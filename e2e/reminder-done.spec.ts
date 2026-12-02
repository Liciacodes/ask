import { expect, test, type Page, type Route } from "@playwright/test"
import { bar, goHome, reminder, status, week } from "./helpers"

// Done and not done, from a card's view in the bar; and a notification's Snooze or Done reaching an open Ask through
// its service worker's message.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

// Wednesday 18 November, 10:20 in Lagos.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

// Its notification went out at 08:00.
const gym = reminder("Gym", "2026-11-18T07:00:00.000Z", { status: "sent", sent_at: "2026-11-18T07:00:01.000Z" })
const card = (page: Page) => week(page).getByRole("option", { name: /^Gym/ })
const markDone = (page: Page) => bar(page).getByRole("button", { name: "Mark done" })
const markNotDone = (page: Page) => bar(page).getByRole("button", { name: "Mark not done" })

// Answers PUT and DELETE /api/reminders/:id/done as the server does, and notes each.
async function fakeDone(page: Page, answer?: (route: Route) => Promise<void>) {
  const requests: string[] = []
  await page.route("**/api/reminders/*/done", async (route) => {
    const method = route.request().method()
    requests.push(method)
    if (answer) return answer(route)
    await route.fulfill({ json: { ...gym, done_at: method === "PUT" ? "2026-11-18T09:20:00.000Z" : null } })
  })
  return requests
}

test("a card's view marks it done: a tick, a grey title, no pill, and it stays put; then not done again", async ({ page }) => {
  const requests = await fakeDone(page)
  await goHome(page, [gym])
  await expect(card(page)).toHaveAccessibleName("Gym, 08:00, exercise, sent")

  await card(page).click()
  await markDone(page).click()

  await expect(bar(page)).toBeHidden()
  await expect(status(page)).toHaveText("Done: Gym")
  await expect(card(page)).toHaveAccessibleName("Gym, 08:00, exercise, sent, done")
  await expect(card(page).locator("[data-card-tick]")).toBeVisible()
  await expect(card(page).locator("[data-card-dot]")).toHaveCount(0)
  await expect(card(page).getByText("Sent", { exact: true })).toHaveCount(0)
  // The title in the same grey as the time under it.
  const colour = (selector: string) => card(page).locator(selector).first().evaluate((element) => getComputedStyle(element).color)
  expect(await colour("[data-card-title-row] > span:last-child")).toBe(await colour("[data-card-time-row]"))

  await card(page).click()
  await markNotDone(page).click()

  await expect(status(page)).toHaveText("Not done: Gym")
  await expect(card(page)).toHaveAccessibleName("Gym, 08:00, exercise, sent")
  await expect(card(page).locator("[data-card-dot]")).toBeVisible()
  await expect(card(page).getByText("Sent", { exact: true })).toBeVisible()
  expect(requests).toEqual(["PUT", "DELETE"])
})

test("by keyboard: Enter on the card, then Mark done", async ({ page }) => {
  await fakeDone(page)
  await goHome(page, [gym])

  // The view opens with Mark done focused, so Enter twice: open it, then mark it.
  await card(page).focus()
  await page.keyboard.press("Enter")
  await expect(markDone(page)).toBeFocused()
  await page.keyboard.press("Enter")

  await expect(status(page)).toHaveText("Done: Gym")
  await expect(card(page)).toHaveAccessibleName(/, done$/)
})

test("a waiting reminder is marked done from its form, and then stays put and opens to be seen, not edited", async ({ page }) => {
  const later = reminder("Gym", "2026-11-19T17:00:00.000Z")
  await page.route("**/api/reminders/*/done", (route) => route.fulfill({ json: { ...later, done_at: "2026-11-18T09:20:00.000Z" } }))
  await goHome(page, [later])
  await expect(card(page)).toHaveAccessibleDescription("Press Enter to edit it, or Space to move it to another day.")

  await card(page).click()
  await expect(bar(page).getByRole("textbox", { name: "Title" })).toBeVisible()
  await markDone(page).click()

  await expect(card(page)).toHaveAccessibleName(/, done$/)
  await expect(card(page)).toHaveAccessibleDescription("Press Enter to open it.")
  await expect(card(page)).toHaveAttribute("data-locked", "")
  await card(page).click()
  await expect(markNotDone(page)).toBeVisible()
  await expect(bar(page).getByRole("textbox")).toHaveCount(0)
})

test("when the server can't change it, the view says so and the card stays as it was", async ({ page }) => {
  await fakeDone(page, (route) => route.fulfill({ status: 500, json: { error: "Try again" } }))
  await goHome(page, [gym])

  await card(page).click()
  await markDone(page).click()

  await expect(bar(page).getByRole("alert")).toHaveText("Ask couldn't change this reminder. Try again.")
  await expect(card(page)).toHaveAccessibleName("Gym, 08:00, exercise, sent")
})

test("a notification's Snooze or Done shows on the card at once, through the service worker's message", async ({ page }) => {
  await goHome(page, [gym])
  const tell = (changed: object) =>
    page.evaluate((reminder) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "reminder-changed", reminder } })), changed)

  // Snoozed to 10:30, waiting again.
  await tell({ ...gym, due_at: "2026-11-18T09:30:00.000Z", status: "pending", sent_at: null })
  await expect(card(page)).toHaveAccessibleName("Gym, 10:30, exercise")

  await tell({ ...gym, due_at: "2026-11-18T09:30:00.000Z", status: "sent", done_at: "2026-11-18T09:31:00.000Z" })
  await expect(card(page)).toHaveAccessibleName("Gym, 10:30, exercise, sent, done")

  // Anything else on that channel is left alone.
  await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "something-else" } })))
  await expect(card(page)).toHaveAccessibleName("Gym, 10:30, exercise, sent, done")
})
