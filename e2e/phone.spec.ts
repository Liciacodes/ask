import { expect, test, type Locator, type Page } from "@playwright/test"
import { askButton, bar, fakeMe, goHome, reminder, search } from "./helpers"

// Ask on a phone: the header keeps the week's 16px side gutter, a touch screen gets no keyboard shortcut hint, and
// the week sits right under the header.

const iPhone = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
}

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const box = async (locator: Locator) => (await locator.boundingBox())!
const board = (page: Page) => page.locator("[data-week-board]")
const tile = (page: Page) => page.locator("header [aria-hidden='true']").first()
const tip = (page: Page) => page.getByText("To get reminders on this device, add Ask to your Home Screen")
const signIn = (page: Page) => page.getByRole("link", { name: "Sign in with Google" })
const shortcut = (page: Page) => askButton(page).locator("kbd")
const week = [reminder("Gym", "2026-11-18T07:00:00Z"), reminder("Lunch with Ada", "2026-11-19T12:00:00Z")]

test.describe("on an iPhone", () => {
  test.use(iPhone)

  test("the phone is a touch screen: no hover and a coarse pointer", async ({ page }) => {
    await goHome(page)
    expect(await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches)).toBe(true)
  })

  test("the header keeps the same 16px side gutter as the week", async ({ page }) => {
    await goHome(page, week)
    await expect(tip(page)).toBeVisible()

    // The week's own gutter, measured, so the header is held to what the week really has.
    const edge = await box(board(page))
    expect(edge.x).toBeCloseTo(16, 0)
    expect(390 - (edge.x + edge.width)).toBeCloseTo(16, 0)

    for (const [name, part] of [
      ["calendar tile", tile(page)],
      ["Ask anything", askButton(page)],
      ["Home Screen tip", tip(page)],
      ["account row", signIn(page)],
    ] as const) {
      const { x, width } = await box(part)
      expect(x, `${name}'s left edge`).toBeCloseTo(edge.x, 0)
      expect(x + width, `${name}'s right edge`).toBeLessThanOrEqual(edge.x + edge.width + 0.5)
    }
    // Nothing scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  })

  test("there's no keyboard shortcut to show: Ask anything has even sides, and an empty week says to tap it", async ({ page }) => {
    await goHome(page)

    await expect(shortcut(page)).toBeHidden()
    const padding = await askButton(page).evaluate((button) => [getComputedStyle(button).paddingLeft, getComputedStyle(button).paddingRight])
    expect(padding[1]).toBe(padding[0])
    await expect(page.getByText("Nothing due this week.")).toHaveText("Nothing due this week. Tap Ask anything to create a reminder.", { useInnerText: true })
  })

  test("the week sits right under the header, with no empty line between", async ({ page }) => {
    await goHome(page, week)
    await expect(board(page).getByRole("option")).toHaveCount(2)

    const above = await box(signIn(page))
    const below = await box(board(page))
    expect(below.y - (above.y + above.height)).toBeLessThanOrEqual(24)
  })

  test("signed in, the account row sits right above the week too", async ({ page }) => {
    await fakeMe(page, () => ({ name: "Ada Lovelace", email: "ada@example.com", picture: null }))
    await goHome(page, week)
    const account = page.getByRole("button", { name: "Account, Ada Lovelace" })
    await expect(account).toBeVisible()
    await expect(board(page).getByRole("option")).toHaveCount(2)

    // The row: the account menu's button, the avatar first.
    const row = await box(account)
    expect(row.x).toBeCloseTo(16, 0)
    expect((await box(board(page))).y - (row.y + row.height)).toBeLessThanOrEqual(24)
  })

  test("an empty week still says so, between the header and the week", async ({ page }) => {
    await goHome(page)
    const hint = page.getByText("Nothing due this week.")
    await expect(hint).toBeVisible()

    const line = await box(hint)
    expect(line.y).toBeGreaterThan((await box(signIn(page))).y)
    expect((await box(board(page))).y).toBeGreaterThan(line.y + line.height)
  })

  // iOS raises the keyboard only for a focus() made while the tap is handled, not in a microtask or a later task.
  // React handles clicks in listeners on the document, so each of those is wrapped to note where focus is the moment
  // it returns, before any microtask runs. The tap's capture listener is where the bar opens, and focus must already
  // be in the search when it returns.
  test("a tap on Ask anything opens the bar with focus in its search, set while the tap is handled", async ({ page }) => {
    await page.addInitScript(() => {
      const seen: { capture: boolean; focused: string }[] = ((window as unknown as { seen: typeof seen }).seen = [])
      const add = EventTarget.prototype.addEventListener
      EventTarget.prototype.addEventListener = function (type, listener, options) {
        if (this !== document || type !== "click" || typeof listener !== "function") return add.call(this, type, listener, options)
        const capture = options === true || (typeof options === "object" && options.capture === true)
        return add.call(this, type, function (this: unknown, event: Event) {
          const result = listener.call(this, event)
          const focused = document.activeElement
          seen.push({ capture, focused: focused?.getAttribute("placeholder") ?? focused?.getAttribute("role") ?? focused?.tagName ?? "" })
          return result
        }, options)
      }
    })
    await goHome(page)

    await askButton(page).tap()
    const seen = await page.evaluate(() => (window as unknown as { seen: { capture: boolean; focused: string }[] }).seen)
    expect(seen.find((one) => one.capture)?.focused).toBe("Type a command or ask anything")

    // And it stays there, so what you type lands in the search.
    await expect(search(page)).toBeFocused()
    await page.keyboard.type("remind")
    await expect(search(page)).toHaveValue("remind")
    await expect(bar(page).getByRole("option", { selected: true })).toHaveAccessibleName("Create reminder")
  })

  // iPhone Safari zooms the page in when a field under 16px is tapped, and stays zoomed after, which cuts off both of
  // the page's gutters. Desktop WebKit doesn't zoom, so this checks the cause: every field's own size.
  test("every field you type into is at least 16px, so Safari never zooms the page", async ({ page }) => {
    await page.route("**/api/notes", (route) => route.fulfill({ json: { reminders: [] } }))
    await goHome(page)
    const fields = bar(page).locator("input:not([type='hidden']), textarea, select, [contenteditable]:not([contenteditable='false'])")
    const tooSmall = () =>
      fields.evaluateAll((all) =>
        all.filter((field) => parseFloat(getComputedStyle(field).fontSize) < 16).map((field) => `${field.outerHTML.slice(0, 80)}: ${getComputedStyle(field).fontSize}`)
      )

    await askButton(page).tap()
    await search(page).tap()
    expect(await tooSmall(), "the bar's search").toEqual([])

    await page.keyboard.type("remind")
    await page.keyboard.press("Enter")
    await expect(page.getByRole("textbox", { name: "Note" })).toBeVisible()
    expect(await fields.count()).toBeGreaterThanOrEqual(2)
    expect(await tooSmall(), "the reminder form").toEqual([])

    await page.keyboard.press("Escape")
    await expect(search(page)).toBeFocused()
    await search(page).fill("show notes")
    await page.keyboard.press("Enter")
    await expect(bar(page).getByRole("combobox", { name: "Search notes" })).toBeFocused()
    expect(await tooSmall(), "the notes search").toEqual([])
  })
})

test("with a mouse and keyboard, the shortcut still shows, and the empty week names it", async ({ page }) => {
  await goHome(page)

  await expect(shortcut(page)).toBeVisible()
  // The shortcut's own words vary (Ctrl+K, ⌘K) and come wrapped in direction marks.
  await expect(page.getByText("Nothing due this week.")).toHaveText(/^Nothing due this week\. Press .+ to create a reminder\.$/, { useInnerText: true })
})
