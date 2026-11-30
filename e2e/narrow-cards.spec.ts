import { expect, test, type Locator, type Page } from "@playwright/test"
import { goHome, reminder } from "./helpers"

// Cards that share an hour share their day's width. Each keeps its whole time, never "2:57 P", and its title, cut
// with "…" if it must; with three or more to an hour, the time alone, and the title in its name and tooltip.

// en-US for the longest times: "12:57 PM".
test.use({ timezoneId: "Africa/Lagos", locale: "en-US", viewport: { width: 1280, height: 900 } })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const thursday = (page: Page) =>
  page.getByRole("list", { name: "Days this week" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Thursday, November 19" }) })

// The time's words are all drawn, inside its card's border, and nothing of them is cut off.
async function expectWhole(card: Locator, time: string) {
  const clock = card.locator("time")
  await expect(clock).toHaveText(time)
  const { fits, inside, sizes } = await clock.evaluate((element) => {
    const words = element.getBoundingClientRect()
    const edge = element.closest('[data-slot="week-board-card"]')!.getBoundingClientRect()
    let clipped = false
    for (let node = element.parentElement; node && node !== element.closest('[data-slot="week-board-card"]'); node = node.parentElement) {
      const box = node.getBoundingClientRect()
      if (getComputedStyle(node).overflow !== "visible" && (words.left < box.left - 0.5 || words.right > box.right + 0.5)) clipped = true
    }
    return {
      sizes: `time ${element.scrollWidth}/${element.clientWidth}, words ${words.left}-${words.right}, card ${edge.left}-${edge.right}`,
      fits: element.scrollWidth <= element.clientWidth + 0.5 && !clipped,
      inside: words.left >= edge.left && words.right <= edge.right && words.top >= edge.top && words.bottom <= edge.bottom,
    }
  })
  expect(fits, `${time} is cut off: ${sizes}`).toBe(true)
  expect(inside, `${time} spills out of its card: ${sizes}`).toBe(true)
}

test("two cards in the same hour each keep their whole time and their title", async ({ page }) => {
  await goHome(page, [
    reminder("Gym", "2026-11-19T11:57:00.000Z"),
    reminder("Call Dad about the garden party", "2026-11-19T11:57:00.000Z"),
  ])

  const cards = thursday(page).getByRole("option")
  await expect(cards).toHaveCount(2)
  for (const card of await cards.all()) {
    await expectWhole(card, "12:57 PM")
    await expect(card.locator("[data-card-title-row]")).toBeVisible()
  }
  // A title too long for its half is cut with "…".
  const long = cards.filter({ hasText: "Call Dad" }).getByText("Call Dad about the garden party")
  await expect(long).toHaveCSS("text-overflow", "ellipsis")
})

test("three cards in the same hour each keep their whole time, with the title in their name and tooltip", async ({ page }) => {
  await goHome(page, [
    reminder("Gym", "2026-11-19T11:57:00.000Z"),
    reminder("Call Dad", "2026-11-19T12:10:00.000Z"),
    reminder("Lunch with Ada", "2026-11-19T12:30:00.000Z"),
  ])

  const cards = thursday(page).getByRole("option")
  await expect(cards).toHaveCount(3)
  for (const [i, time] of ["12:57 PM", "1:10 PM", "1:30 PM"].entries()) await expectWhole(cards.nth(i), time)
  await expect(cards.nth(2)).toHaveAttribute("title", "Lunch with Ada")
  await expect(cards.nth(2)).toHaveAccessibleName(/^Lunch with Ada, 1:30 PM/)
})
