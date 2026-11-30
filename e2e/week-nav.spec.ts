import { expect, test, type Locator, type Page } from "@playwright/test"
import { did, fakeAgent, proposes, turn } from "./fake-agent"
import { addTextField, bar, fakeWeeks, goHome, openBar, reminder, search, week } from "./helpers"

// Moving between weeks: the arrows, [ and ], This week, a save in another week, and the slide between weeks.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

// Wednesday 18 November, 10:20 in Lagos: this week is 16 to 22 November.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)"

const days = (page: Page) => page.getByRole("list", { name: "Days this week" })
const day = (page: Page, name: string) => days(page).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) })
const previous = (page: Page) => page.getByRole("button", { name: "Previous week" })
const next = (page: Page) => page.getByRole("button", { name: "Next week" })
const thisWeek = (page: Page) => page.getByRole("button", { name: "This week", exact: true })
const shows = (page: Page, range: RegExp) => expect(week(page)).toHaveAccessibleName(range)

const THIS_WEEK = /^This week, 16\s*–\s*22 Nov$/
const NEXT_WEEK = /^Week of 23\s*–\s*29 Nov$/
const LAST_WEEK = /^Week of 9\s*–\s*15 Nov$/

const gym = reminder("Gym", "2026-11-18T07:00:00.000Z")
const swim = reminder("Swim", "2026-11-25T17:00:00.000Z")
const run = reminder("Run", "2026-11-11T06:30:00.000Z")

// Sets the speed of the page's animation clock: 0.1 plays everything at a tenth. Durations and curves read the same.
async function animationSpeed(page: Page, playbackRate: number) {
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("Animation.enable")
  await devtools.send("Animation.setPlaybackRate", { playbackRate })
}

type Running = { target: string; keyframes: Record<string, string>[]; duration: number; easing: string }

// Every animation running in the page, as soon as there is one, read in the same step.
async function startedAnimations(page: Page): Promise<Running[]> {
  const handle = await page.waitForFunction(() => {
    const list = document.getAnimations().map((animation) => {
      const effect = animation.effect as KeyframeEffect
      const target = effect.target as HTMLElement
      return {
        target: target.getAttribute("aria-label") ?? target.dataset.slot ?? target.tagName.toLowerCase(),
        keyframes: effect.getKeyframes().map((frame) =>
          Object.fromEntries(Object.entries(frame).filter(([key]) => !["offset", "computedOffset", "easing", "composite"].includes(key)).map(([key, value]) => [key, String(value)]))
        ),
        duration: Number(effect.getTiming().duration),
        easing: String(effect.getTiming().easing),
      }
    })
    return list.length > 0 ? list : null
  })
  return handle.jsonValue() as Promise<Running[]>
}

const atRest = async (page: Page) => {
  await page.waitForFunction(() => document.getAnimations().length === 0)
  const style = await days(page).evaluate((list) => ({ transform: getComputedStyle(list).transform, opacity: getComputedStyle(list).opacity }))
  expect(style).toEqual({ transform: "none", opacity: "1" })
}

const box = async (locator: Locator) => (await locator.boundingBox())!
// Where it sits: the heading's box widens when This week appears beside the line under it.
const place = async (locator: Locator) => {
  const { x, y } = await box(locator)
  return { x, y }
}

test("the arrows go a week on and back, each week with its own reminders and month", async ({ page }) => {
  const asked = await fakeWeeks(page, [gym, swim, run])
  await goHome(page, "already faked")
  await expect(day(page, "Wednesday 18 November").getByRole("option")).toContainText(["Gym"])

  await next(page).click()
  await shows(page, NEXT_WEEK)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("November 2026")
  await expect(day(page, "Wednesday 25 November").getByRole("option")).toContainText(["Swim"])
  await expect(days(page).getByRole("option")).toHaveCount(1)

  await previous(page).click()
  await previous(page).click()
  await shows(page, LAST_WEEK)
  await expect(day(page, "Wednesday 11 November").getByRole("option")).toContainText(["Run"])
  await expect(days(page).getByRole("option")).toHaveCount(1)
  // Each week is asked of the server by its Monday.
  expect(asked).toEqual(["2026-11-16", "2026-11-23", "2026-11-16", "2026-11-09"])
})

test("a week that spans two months names both", async ({ page }) => {
  await fakeWeeks(page, [])
  await goHome(page, "already faked")

  await next(page).click()
  await next(page).click()

  await shows(page, /^Week of 30 Nov\s*–\s*6 Dec$/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nov – Dec 2026")
  await expect(page.getByText(/^Nothing due in the week of 30 Nov\s*–\s*6 Dec\.$/)).toBeVisible()
})

test("[ and ] go a week back and on, but not while typing or with the bar open", async ({ page }) => {
  await fakeWeeks(page, [gym, swim, run])
  await goHome(page, "already faked")
  await expect(previous(page)).toHaveAttribute("aria-keyshortcuts", "[")
  await expect(next(page)).toHaveAttribute("aria-keyshortcuts", "]")

  await page.keyboard.press("]")
  await shows(page, NEXT_WEEK)
  await page.keyboard.press("[")
  await page.keyboard.press("[")
  await shows(page, LAST_WEEK)

  const field = await addTextField(page)
  await field.click()
  await page.keyboard.type("[]")
  await expect(field).toHaveValue("[]")
  await shows(page, LAST_WEEK)

  await openBar(page)
  await page.keyboard.type("]")
  await expect(search(page)).toHaveValue("]")
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await expect(bar(page)).toBeHidden()
  await shows(page, LAST_WEEK)
})

test("today's dark circle and the now line show only in the week with today in it", async ({ page }) => {
  await fakeWeeks(page, [])
  await goHome(page, "already faked")
  await expect(page.locator('[aria-current="date"]')).toHaveCount(1)
  await expect(page.locator("[data-now]")).toHaveCount(1)

  await next(page).click()
  await shows(page, NEXT_WEEK)
  await expect(page.locator('[aria-current="date"]')).toHaveCount(0)
  await expect(page.locator("[data-now]")).toHaveCount(0)
  // The calendar tile keeps today, whichever week is shown.
  await expect(page.locator("header").getByText("18", { exact: true })).toBeVisible()

  await previous(page).click()
  await expect(page.locator('[aria-current="date"]')).toHaveCount(1)
  await expect(page.locator("[data-now]")).toHaveCount(1)
})

test("This week shows only in another week, and goes back to this week", async ({ page }) => {
  await fakeWeeks(page, [gym, swim])
  await goHome(page, "already faked")
  await expect(thisWeek(page)).toHaveCount(0)

  await next(page).click()
  await next(page).click()
  await expect(thisWeek(page)).toBeVisible()

  await thisWeek(page).click()
  await shows(page, THIS_WEEK)
  await expect(thisWeek(page)).toHaveCount(0)
  await expect(day(page, "Wednesday 18 November").getByRole("option")).toContainText(["Gym"])
})

test("the arrows and This week are 44px targets with a focus ring", async ({ page }) => {
  await fakeWeeks(page, [])
  await goHome(page, "already faked")
  await next(page).click()

  for (const button of [previous(page), next(page), thisWeek(page)]) {
    const { width, height } = await box(button)
    expect(width).toBeGreaterThanOrEqual(44)
    expect(height).toBeGreaterThanOrEqual(44)
    await button.focus()
    // A keyboard focus: the ring follows :focus-visible.
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Tab")
    await expect(button).toBeFocused()
    await expect(button).toHaveCSS("outline-style", "solid")
    await expect(button).toHaveCSS("outline-width", "2px")
  }
})

test.describe("late in the evening, on a short screen", () => {
  test.use({ viewport: { width: 1280, height: 560 } })

  test("Show this week goes back to this week and brings the now line into view", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-11-18T21:30:00+01:00"))
    await fakeWeeks(page, [])
    await goHome(page, "already faked")
    await expect(page.locator("[data-now]")).not.toBeInViewport()

    await next(page).click()
    await shows(page, NEXT_WEEK)
    await openBar(page)
    await page.keyboard.type("show this")
    await page.keyboard.press("Enter")

    await expect(bar(page)).toBeHidden()
    await shows(page, THIS_WEEK)
    await expect(page.locator("[data-now]")).toBeInViewport()
  })
})

test("a reminder the AI saves in another week shows that week, with its card ringed", async ({ page }) => {
  const card = { title: "Swim", description: null, date: "2026-11-25", time: "18:00", category: "exercise" } as const
  await fakeAgent(
    page,
    turn(proposes("createReminder", { title: "Swim", date: "2026-11-25", time: "18:00", category: "exercise" }, { action: "create", reminder: card })),
    turn(did("create", swim))
  )
  await fakeWeeks(page, [gym, swim])
  await goHome(page, "already faked")
  await openBar(page)
  await page.keyboard.type("swim on 25 november at 6pm")
  await page.keyboard.press("Enter")
  await expect(bar(page).getByRole("button", { name: "Save", exact: true })).toBeVisible()
  // Nothing moves until the yes.
  await shows(page, THIS_WEEK)

  await page.keyboard.press("Enter")

  await shows(page, NEXT_WEEK)
  const swimCard = day(page, "Wednesday 25 November").getByRole("option")
  await expect(swimCard).toContainText("Swim")
  await expect(swimCard).toHaveAttribute("data-newest", "")
})

test.describe("the slide between weeks", () => {
  test("next week slides in from the right and the last from the left: 200ms, ease-out, only the days, only transform and opacity", async ({ page }) => {
    await fakeWeeks(page, [])
    await goHome(page, "already faked")
    await animationSpeed(page, 0.1)
    const headerBefore = await place(page.getByRole("heading", { level: 1 }))

    await next(page).click()
    const slide = await startedAnimations(page)
    expect(slide).toEqual([
      {
        target: "Days this week",
        keyframes: [
          { transform: "translateX(32px)", opacity: "0" },
          { transform: "none", opacity: "1" },
        ],
        duration: 200,
        easing: EASE_OUT,
      },
    ])
    // The header stays where it is.
    expect(await place(page.getByRole("heading", { level: 1 }))).toEqual(headerBefore)
    await atRest(page)

    await previous(page).click()
    const back = await startedAnimations(page)
    expect(back.map((animation) => animation.keyframes[0])).toEqual([{ transform: "translateX(-32px)", opacity: "0" }])
    await atRest(page)
  })

  test("quick clicks with answers out of order end on the right week, at rest, never showing another week's reminders", async ({ page }) => {
    // One reminder a week: 18 Nov, then each Wednesday to 23 December.
    const weekly = ["Gym", "Swim", "Yoga", "Row", "Ride", "Hike"].map((title, i) =>
      reminder(title, new Date(Date.parse("2026-11-18T17:00:00.000Z") + i * 7 * 86_400_000).toISOString())
    )
    const held = new Map<string, () => void>()
    await fakeWeeks(page, weekly, (date) => (date === "2026-11-16" ? Promise.resolve() : new Promise<void>((answer) => held.set(date, answer))))
    await goHome(page, "already faked")
    await expect(days(page).getByRole("option")).toContainText(["Gym"])
    await animationSpeed(page, 0.1)

    for (let i = 0; i < 5; i++) await next(page).click()

    await shows(page, /^Week of 21\s*–\s*27 Dec$/)
    // Each click stopped the slide before it: one runs, not five.
    expect(await days(page).evaluate((list) => list.getAnimations().length)).toBe(1)
    // Its answer isn't in yet, so no week's cards show, least of all this week's.
    await expect(days(page).getByRole("option")).toHaveCount(0)
    await expect(page.getByText("Loading this week…")).toBeVisible()

    // The newest answer first, then the older ones the page gave up on.
    expect([...held.keys()]).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"])
    for (const date of [...held.keys()].reverse()) held.get(date)!()

    await expect(day(page, "Wednesday 23 December").getByRole("option")).toContainText(["Hike"])
    await expect(days(page).getByRole("option")).toHaveCount(1)
    await atRest(page)
  })

  test.describe("with reduced motion", () => {
    test.use({ reducedMotion: "reduce" })

    test("weeks change at once, with no slide", async ({ page }) => {
      await fakeWeeks(page, [])
      await goHome(page, "already faked")
      // A slide would last 2 seconds at a tenth of the speed, so it can't finish before it's looked for.
      await animationSpeed(page, 0.1)
      const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

      await next(page).click()
      await shows(page, NEXT_WEEK)
      await frames()
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)

      await previous(page).click()
      await shows(page, THIS_WEEK)
      await frames()
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
    })
  })
})
