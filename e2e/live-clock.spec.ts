import { expect, test, type Page } from "@playwright/test"
import { goHome, reminder } from "./helpers"

// The week runs on one clock: today's column and the now line move to a new day together, and a new week loads its
// own reminders. Here the browser's clock runs, from a minute before midnight.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

const day = (page: Page, name: string) =>
  page.getByRole("list", { name: "Days this week" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) })

test("at midnight, today's circle and the now line move to the new day together", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-18T23:59:00+01:00") })
  // A reminder at 00:30 and one at 23:30 stretch the hours shown to the whole day, so the now line shows at both.
  await goHome(page, [reminder("Night bus", "2026-11-20T22:30:00Z"), reminder("Early run", "2026-11-20T23:30:00Z")])
  const wednesday = day(page, "Wednesday 18 November")
  const thursday = day(page, "Thursday 19 November")
  await expect(wednesday).toHaveAttribute("aria-current", "date")
  await expect(wednesday.locator("[data-now]")).toHaveCount(1)

  await page.clock.runFor(2 * 60_000)

  await expect(thursday).toHaveAttribute("aria-current", "date")
  await expect(wednesday).not.toHaveAttribute("aria-current", "date")
  await expect(thursday.locator("[data-now]")).toHaveCount(1)
  await expect(page.locator("[data-now]")).toHaveCount(1)
})

test("at midnight into a new week, the week moves on and loads its own reminders", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-22T23:59:00+01:00") })
  const asked: string[] = []
  await page.route("**/api/week?*", (route) => {
    asked.push(new Date().toISOString())
    const reminders = asked.length === 1 ? [reminder("Old week", "2026-11-22T08:00:00Z")] : [reminder("New week", "2026-11-23T08:00:00Z")]
    return route.fulfill({ json: { timezone: "Africa/Lagos", reminders } })
  })
  await goHome(page, "already faked")
  await expect(day(page, "Sunday 22 November")).toHaveAttribute("aria-current", "date")
  await expect(page.getByRole("option", { name: /^Old week/ })).toBeVisible()

  await page.clock.runFor(2 * 60_000)

  await expect(day(page, "Monday 23 November")).toHaveAttribute("aria-current", "date")
  await expect(page.getByRole("option", { name: /^New week/ })).toBeVisible()
  expect(asked).toHaveLength(2)
})
