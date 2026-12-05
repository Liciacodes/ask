import { expect, test, type Page } from "@playwright/test"
import { did, fakeAgent, proposes, says, turn } from "./fake-agent"
import { bar, fakeMe, fakeSave, fakeWeeks, goHome, openBar, openForm, reminder, status, title } from "./helpers"

// Every word on the main screens, light and dark, reads at 4.5:1 against what's behind it, large text too; only
// graphics, like icons, need just 3:1. Measured from the colours the browser paints.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

type Low = { text: string; ratio: number; needs: number }

// Runs in the page. Each element with words of its own: its colour, faded by any opacity above it, against each
// background that can be behind it (with and without a highlighter stroke), at the worst of them. While the bar is
// open, only the bar counts: the page behind it is dimmed and out of reach. With a `scope`, only what's inside it
// counts, bar or not.
function lowContrast(scope: string | null): Low[] {
  type Rgba = [number, number, number, number]
  const parse = (value: string): Rgba[] =>
    [...value.matchAll(/rgba?\(([^)]*)\)|color\(srgb ([^)]*)\)/g)].map((match) => {
      const parts = (match[1] ?? match[2]).split(/[\s,/]+/).filter(Boolean).map(Number)
      const scale = match[1] !== undefined ? 255 : 1
      return [parts[0] / scale, parts[1] / scale, parts[2] / scale, parts[3] ?? 1]
    })
  const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba
  const channel = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const luminance = ([r, g, b]: Rgba) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
  const ratio = (a: Rgba, b: Rgba) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (light + 0.05) / (dark + 0.05)
  }

  function backgrounds(element: Element): Rgba[] {
    const layers: { fill?: Rgba; strokes: Rgba[] }[] = []
    let base: Rgba = [1, 1, 1, 1]
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      const fill = parse(style.backgroundColor)[0]
      const strokes = parse(style.backgroundImage).filter((color) => color[3] > 0)
      if (fill && fill[3] >= 1) {
        base = fill
        layers.push({ strokes })
        break
      }
      layers.push({ fill: fill && fill[3] > 0 ? fill : undefined, strokes })
    }
    let behind = [base]
    for (const { fill, strokes } of layers.reverse()) {
      if (fill) behind = behind.map((color) => over(fill, color))
      for (const stroke of strokes) behind = [...behind, ...behind.map((color) => over(stroke, color))]
    }
    return behind
  }

  const opacity = (element: Element) => {
    let total = 1
    for (let node: Element | null = element; node; node = node.parentElement) total *= Number(getComputedStyle(node).opacity)
    return total
  }

  const open = document.querySelector("dialog:modal, [role=dialog][aria-modal=true]")
  const low: Low[] = []
  for (const element of document.body.querySelectorAll("*")) {
    if (scope) {
      if (!element.closest(scope)) continue
      // A picker's list opens in a layer of its own, above the bar, so it counts too.
    } else if (open && !open.contains(element) && !element.closest('[data-slot="select-content"]')) continue
    const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element : null
    const words = field
      ? field.value || field.placeholder
      : [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("").trim()
    if (!words) continue
    const box = element.getBoundingClientRect()
    if (box.width <= 1 || box.height <= 1 || !element.checkVisibility({ visibilityProperty: true })) continue
    const style = getComputedStyle(element)
    const painted = parse(field && !field.value ? getComputedStyle(field, "::placeholder").color : style.color)[0]
    if (!painted || painted[3] === 0) continue
    // Words need 4.5:1 whatever their size; only graphics, like an icon, get by with 3:1.
    const needs = element.closest("[data-graphic]") ? 3 : 4.5
    const text: Rgba = [painted[0], painted[1], painted[2], painted[3] * opacity(element)]
    const worst = Math.min(...backgrounds(element).map((behind) => ratio(over(text, behind), behind)))
    if (worst < needs) low.push({ text: words.slice(0, 60), ratio: Math.round(worst * 100) / 100, needs })
  }
  return low
}

async function expectReadable(page: Page, scope: string | null = null) {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"))
  expect(await page.evaluate(lowContrast, scope)).toEqual([])
}

// Every card is white, whatever its category: only its dot takes the category's colour. The dot is decoration, because
// the grey icon and the card's name say the category too, so it isn't measured. The grey icons are: here, as a
// graphic at 3:1, on each surface one is drawn on. Words are all measured where the screens draw them.
async function addIconSwatches(page: Page) {
  await page.evaluate(() => {
    const shelf = document.createElement("div")
    shelf.dataset.iconSwatches = ""
    // A card's icon on the card; the bar card's icon on its white tile, inside the soft grey card; the form's on its
    // soft tile; the bar's command icons on the chosen row's tint.
    for (const surface of ["--surface", "--soft", "--selected", "--today"]) {
      const behind = document.createElement("div")
      behind.style.cssText = `background-color: var(${surface}); padding: 4px`
      const icon = document.createElement("span")
      icon.dataset.graphic = ""
      icon.style.cssText = "color: var(--muted)"
      icon.textContent = `■ icon on ${surface}`
      behind.append(icon)
      shelf.append(behind)
    }
    document.querySelector("main")!.append(shelf)
  })
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    test("the header's calendar tile, the week with its Sent and Not sent pills, a status line, and the grey icons", async ({ page }) => {
      await fakeSave(page)
      await goHome(page, [
        // Today's column is tinted, so a card there is measured on it too.
        reminder("Dentist", "2026-11-18T08:00:00Z", { category: "health", description: "Bring the forms" }),
        reminder("Invoice", "2026-11-16T08:00:00Z", { status: "sent", sent_at: "2026-11-16T08:00:01Z", category: "work" }),
        reminder("Call Dad", "2026-11-17T17:30:00Z", { status: "failed", category: "call" }),
      ])
      await openForm(page)
      await title(page).fill("Buy milk")
      await page.keyboard.press("Enter")
      await expect(status(page)).toContainText("Saved Buy milk")
      await addIconSwatches(page)

      // Proves the tile, the pills and today's dark circle are among the words measured.
      const words = ["Nov", "18", "Sent", "Not sent"]
      for (const word of words) expect(await page.getByText(word, { exact: true }).count(), word).toBeGreaterThan(0)
      await expectReadable(page)
    })

    test("the header signed in, and a guest's Sign in link after a sign-in that failed", async ({ page }) => {
      await fakeMe(page, () => ({ name: "Ada Lovelace", email: "ada@example.com", picture: null }))
      await goHome(page)
      await expect(page.getByRole("button", { name: "Account, Ada Lovelace" })).toBeVisible()
      await expectReadable(page)

      await page.unroute("**/api/auth/me")
      await fakeMe(page, () => null)
      await page.goto("/?signin=failed")
      await expect(page.getByText("Couldn't sign in with Google. Try again.")).toBeVisible()
      await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
      await expectReadable(page)
    })

    test("the account menu, with Delete account in red, chosen and not", async ({ page }) => {
      await fakeMe(page, () => ({ name: "Ada Lovelace", email: "ada@example.com", picture: null }))
      await goHome(page)
      await page.getByRole("button", { name: "Account, Ada Lovelace" }).focus()
      await page.keyboard.press("Enter")
      await expect(page.getByRole("menuitem", { name: "Connect Ask to Claude" })).toBeFocused()
      await expectReadable(page)

      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("ArrowDown")
      await expect(page.getByRole("menuitem", { name: "Delete account" })).toBeFocused()
      await expectReadable(page)
    })

    test("the Delete your account? dialog, and its message when deleting fails", async ({ page }) => {
      await fakeMe(page, () => ({ name: "Ada Lovelace", email: "ada@example.com", picture: null }))
      await page.route("**/api/account", (route) => route.fulfill({ status: 500 }))
      await goHome(page)
      await page.getByRole("button", { name: "Account, Ada Lovelace" }).click()
      await page.getByRole("menuitem", { name: "Delete account" }).click()
      const dialog = page.getByRole("alertdialog", { name: "Delete your account?" })
      await expect(dialog).toBeVisible()
      await expectReadable(page, "[role='alertdialog']")

      await dialog.getByRole("button", { name: "Delete account" }).click()
      await expect(dialog.getByRole("alert")).toHaveText("Couldn't delete your account. Try again.")
      await expectReadable(page, "[role='alertdialog']")
    })

    test("the bar's list, with a row chosen", async ({ page }) => {
      await goHome(page)
      await openBar(page)
      await page.keyboard.type("re")

      await expect(bar(page).getByRole("option", { selected: true })).toHaveCount(1)
      await expectReadable(page)
    })

    test("the New reminder form, with a problem under a field", async ({ page }) => {
      await goHome(page)
      await openForm(page)
      await page.keyboard.press("Enter")

      await expect(page.locator('[data-slot="field-error"]').first()).toBeVisible()
      await expectReadable(page)
    })

    test("the New reminder form with its category picker open", async ({ page }) => {
      await goHome(page)
      await openForm(page)
      await page.keyboard.type("Dentist")
      await bar(page).getByRole("combobox", { name: "Category" }).click()

      await expect(page.getByRole("option", { name: "Health", exact: true })).toBeVisible()
      // Proves the picker's own words are among those measured, wherever its list is drawn.
      expect(await page.locator('[data-slot="select-content"]').getByText("Shopping").count()).toBe(1)
      await expectReadable(page)
    })

    test("a conversation with a change waiting for your OK", async ({ page }) => {
      const dentist = reminder("Dentist", "2026-11-18T08:00:00.000Z")
      const card = { title: "Dentist", description: "Bring the forms", date: "2026-11-18", time: "09:00", category: "health" } as const
      await fakeAgent(
        page,
        turn(says("Here it is."), proposes("changeReminder", { id: dentist.id, date: "2026-11-19" }, { action: "change", before: card, after: { ...card, date: "2026-11-19" } }))
      )
      await goHome(page, [dentist])
      await openBar(page)
      await page.keyboard.type("move the dentist to tomorrow")
      await page.keyboard.press("Enter")

      await expect(bar(page).getByRole("button", { name: "Save changes" })).toBeVisible()
      await expectReadable(page)
    })

    test("the card a waiting change would move, still readable while it steps back", async ({ page }) => {
      const dentist = reminder("Dentist", "2026-11-18T08:00:00.000Z", { category: "health", status: "sent", sent_at: "2026-11-18T08:00:01.000Z" })
      const card = { title: "Dentist", description: null, date: "2026-11-18", time: "09:00", category: "health" } as const
      await fakeAgent(page, turn(proposes("changeReminder", { id: dentist.id, date: "2026-11-19" }, { action: "change", before: card, after: { ...card, date: "2026-11-19" } })))
      await goHome(page, [dentist])
      await openBar(page)
      await page.keyboard.type("move the dentist to tomorrow")
      await page.keyboard.press("Enter")
      await expect(page.locator("[data-replaced]")).toBeVisible()

      // Proves its words, the title, the time and the Sent pill, are among those measured.
      expect(await page.locator("[data-replaced]").getByText("Sent", { exact: true }).count()).toBe(1)
      await expectReadable(page, "[data-replaced]")
    })

    test("a dashed card waiting for your OK, with its Not saved pill", async ({ page }) => {
      const card = { title: "Call Ada", description: null, date: "2026-11-20", time: "18:00", category: "call" } as const
      await fakeAgent(page, turn(proposes("createReminder", { title: "Call Ada", date: "2026-11-20", time: "18:00", category: "call" }, { action: "create", reminder: card })))
      await goHome(page)
      await openBar(page)
      await page.keyboard.type("call ada friday at 6pm")
      await page.keyboard.press("Enter")
      await expect(page.locator("[data-dashed]")).toBeVisible()

      // Proves the dashed card's own words are among those measured.
      expect(await page.locator("[data-dashed]").getByText("Not saved", { exact: true }).count()).toBe(1)
      await expectReadable(page, "[data-dashed]")
    })

    test("a reminder the AI saved, with its Add to Google Calendar link on the soft grey card", async ({ page }) => {
      const card = { title: "Call Ada", description: null, date: "2026-11-20", time: "18:00", category: "call" } as const
      const saved = reminder("Call Ada", "2026-11-20T17:00:00.000Z", { category: "call" })
      await fakeAgent(
        page,
        turn(proposes("createReminder", { title: "Call Ada", date: "2026-11-20", time: "18:00", category: "call" }, { action: "create", reminder: card })),
        turn(did("create", saved))
      )
      await goHome(page)
      await openBar(page)
      await page.keyboard.type("call ada friday at 6pm")
      await page.keyboard.press("Enter")
      await expect(bar(page).getByRole("button", { name: "Save", exact: true })).toBeVisible()
      await page.keyboard.press("Enter")

      await expect(bar(page).getByRole("link", { name: /^Add to Google Calendar/ })).toBeVisible()
      await expectReadable(page)
    })

    test("a cancel waiting for your OK, with its red Cancel reminder button on the soft grey card", async ({ page }) => {
      const dentist = reminder("Dentist", "2026-11-19T08:00:00.000Z", { category: "health" })
      const card = { title: "Dentist", description: null, date: "2026-11-19", time: "09:00", category: "health" } as const
      await fakeAgent(page, turn(proposes("cancelReminder", { id: dentist.id }, { action: "cancel", reminder: card })))
      await goHome(page, [dentist])
      await openBar(page)
      await page.keyboard.type("cancel the dentist")
      await page.keyboard.press("Enter")

      await expect(bar(page).getByRole("button", { name: "Cancel reminder" })).toBeVisible()
      await expectReadable(page)
    })

    test("a reminder opened to edit, with its Add to Google Calendar link and red Delete reminder button", async ({ page }) => {
      await goHome(page, [reminder("Dentist", "2026-11-19T08:00:00.000Z", { description: "Bring the forms" })])
      await page.getByRole("option", { name: /^Dentist/ }).click()

      await expect(bar(page).getByRole("button", { name: "Delete reminder" })).toBeVisible()
      await expect(bar(page).getByRole("link", { name: /^Add to Google Calendar/ })).toBeVisible()
      await expectReadable(page)
    })

    test("a done card, grey with its tick, in today's tinted column, and the done status line", async ({ page }) => {
      const gym = reminder("Gym", "2026-11-18T07:00:00.000Z", { status: "sent", sent_at: "2026-11-18T07:00:01.000Z", category: "exercise" })
      await page.route("**/api/reminders/*/done", (route) => route.fulfill({ json: { ...gym, done_at: "2026-11-18T09:20:00.000Z" } }))
      await goHome(page, [gym])
      await page.getByRole("option", { name: /^Gym/ }).click()
      await bar(page).getByRole("button", { name: "Mark done" }).click()

      await expect(status(page)).toHaveText("Done: Gym")
      await expect(page.locator("[data-done] [data-card-tick]")).toBeVisible()
      await addIconSwatches(page)
      await expectReadable(page)
    })

    test("a sent reminder opened to see, with its Sent pill, its note, Mark done and Add to Google Calendar", async ({ page }) => {
      await goHome(page, [
        reminder("Invoice", "2026-11-16T08:00:00Z", { status: "sent", sent_at: "2026-11-16T08:00:01Z", category: "work", description: "Send to Ada" }),
      ])
      await page.getByRole("option", { name: /^Invoice/ }).click()

      await expect(bar(page).getByRole("button", { name: "Mark done" })).toBeFocused()
      await expect(bar(page).getByText("Sent", { exact: true })).toBeVisible()
      await expectReadable(page)
    })

    test("a done reminder opened to see, with its Done pill and Mark not done", async ({ page }) => {
      await goHome(page, [reminder("Invoice", "2026-11-16T08:00:00Z", { status: "sent", category: "work", done_at: "2026-11-16T09:00:00Z" })])
      await page.getByRole("option", { name: /^Invoice/ }).click()

      await expect(bar(page).getByRole("button", { name: "Mark not done" })).toBeVisible()
      await expect(bar(page).getByText("Done", { exact: true })).toBeVisible()
      await expectReadable(page)
    })

    test("the header's Turn on reminders button, and the note when notifications are blocked", async ({ page }) => {
      // Undecided, as a real browser starts (headless Chromium starts at "denied"), then a no to the prompt.
      await page.addInitScript(() => {
        let permission: NotificationPermission = "default"
        Object.defineProperty(Notification, "permission", { configurable: true, get: () => permission })
        Notification.requestPermission = async () => (permission = "denied")
      })
      await goHome(page)
      const turnOn = page.getByRole("button", { name: "Turn on reminders" })
      await expect(turnOn).toBeVisible()
      await expectReadable(page)

      await turnOn.click()
      await expect(page.getByRole("status").filter({ hasText: "Notifications are blocked for Ask." })).toBeVisible()
      await expectReadable(page)
    })

    test.describe("on an iPhone outside the Home Screen", () => {
      test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" })

      test("the note saying to add Ask to the Home Screen", async ({ page }) => {
        await goHome(page)
        await expect(page.getByRole("status").filter({ hasText: "add Ask to your Home Screen" })).toBeVisible()
        await expectReadable(page)
      })

      test.describe("at iPhone size, on a touch screen", () => {
        test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

        test("the header, Ask anything without its shortcut, and the empty week's line", async ({ page }) => {
          await goHome(page)
          await expect(page.getByText("Tap Ask anything to create a reminder.")).toBeVisible()
          await expectReadable(page)
        })
      })
    })

    for (const [path, heading] of [
      ["/privacy", "Privacy"],
      ["/terms", "Terms"],
    ]) {
      test(`the ${heading} page, with its links and footer`, async ({ page }) => {
        await page.goto(path)

        await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading)
        await expect(page.getByRole("navigation", { name: "Legal" })).toBeVisible()
        await expectReadable(page)
      })
    }

    test("Connect Ask to Claude, with a new token, the list and the commands", async ({ page }) => {
      await fakeMe(page, () => ({ name: "Ada Lovelace", email: "ada@example.com", picture: null }))
      const cursor = { id: crypto.randomUUID(), name: "Cursor", prefix: "ask_pat_Ab12", created_at: "2026-11-10T09:00:00.000Z", last_used_at: null }
      await page.route("**/api/tokens", (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: { tokens: [cursor] } })
          : route.fulfill({ status: 201, json: { ...cursor, id: crypto.randomUUID(), name: "Claude Code", token: `ask_pat_${"Xy3k".repeat(10)}abc` } })
      )
      await page.route("**/api/tokens/*", (route) => route.fulfill({ status: 500 }))
      await page.goto("/connect")
      await expect(page.getByRole("list", { name: "Your tokens" })).toBeVisible()
      await expectReadable(page)

      await page.getByRole("textbox", { name: "Token name" }).fill("Claude Code")
      await page.getByRole("button", { name: "Create token" }).click()
      await expect(page.getByText("Copy this now. You won't see it again.")).toBeVisible()
      await expectReadable(page)

      // A name the server refuses, under the field.
      await page.route("**/api/tokens", (route) => route.fulfill({ status: 409, json: { error: "You have 10 tokens. Revoke one first." } }))
      await page.getByRole("textbox", { name: "Token name" }).fill("One more")
      await page.getByRole("button", { name: "Create token" }).click()
      await expect(page.getByText("You have 10 tokens. Revoke one first.")).toBeVisible()
      await expectReadable(page)

      // The Revoke dialog, and its message when revoking fails.
      await page.getByRole("button", { name: "Revoke Cursor" }).click()
      const dialog = page.getByRole("alertdialog")
      await expect(dialog).toBeVisible()
      await expectReadable(page, "[role='alertdialog']")
      await dialog.getByRole("button", { name: "Revoke" }).click()
      await expect(dialog.getByRole("alert")).toHaveText("Couldn't revoke the token. Try again.")
      await expectReadable(page, "[role='alertdialog']")
    })

    test("Connect Ask to Claude for a guest", async ({ page }) => {
      await fakeMe(page, () => null)
      await page.goto("/connect")
      await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
      await expectReadable(page)
    })

    test("another week, with its This week button and arrows, and three cards crowded into one hour", async ({ page }) => {
      await fakeWeeks(page, [
        reminder("Gym", "2026-11-26T11:57:00.000Z", { category: "exercise" }),
        reminder("Call Dad", "2026-11-26T12:10:00.000Z", { category: "call", status: "sent", sent_at: "2026-11-26T12:10:01.000Z" }),
        reminder("Lunch with Ada", "2026-11-26T12:30:00.000Z", { category: "food" }),
        reminder("Dentist", "2026-11-27T08:00:00.000Z", { category: "health" }),
        reminder("Invoice", "2026-11-27T08:00:00.000Z", { category: "work" }),
      ])
      await goHome(page, "already faked")
      await page.getByRole("button", { name: "Next week" }).click()
      await expect(page.locator("[data-crowded]")).toHaveCount(3)

      // Proves This week's words and the crowded cards' times are among those measured.
      expect(await page.getByRole("button", { name: "This week", exact: true }).getByText("This week").count()).toBe(1)
      expect(await page.locator("[data-crowded] time").count()).toBe(3)
      await expectReadable(page)
    })

    test("Show notes, with a row chosen", async ({ page }) => {
      await page.route("**/api/notes", (route) =>
        route.fulfill({
          json: {
            reminders: [
              reminder("Dentist", "2026-11-26T08:00:00.000Z", { category: "health", description: "Bring the forms" }),
              reminder("Call Dad", "2026-12-03T17:30:00.000Z", { category: "call", description: "Ask about the garden", status: "failed" }),
            ],
          },
        })
      )
      await goHome(page)
      await openBar(page)
      await page.keyboard.type("show notes")
      await page.keyboard.press("Enter")

      await expect(bar(page).getByRole("option", { selected: true })).toContainText("Dentist")
      await expectReadable(page)
    })

    test("Show notes with none yet", async ({ page }) => {
      await page.route("**/api/notes", (route) => route.fulfill({ json: { reminders: [] } }))
      await goHome(page)
      await openBar(page)
      await page.keyboard.type("show notes")
      await page.keyboard.press("Enter")

      await expect(bar(page).getByText("No reminders have notes yet.")).toBeVisible()
      await expectReadable(page)
    })

    test("the week when it can't load", async ({ page }) => {
      await page.route("**/api/week?*", (route) => route.fulfill({ status: 500, json: { error: "Database unavailable" } }))
      await goHome(page, "already faked")

      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible()
      await expectReadable(page)
    })
  })
}
