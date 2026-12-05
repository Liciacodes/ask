import { expect, test, type Page, type Route } from "@playwright/test"
import { fakeMe, goHome, reminder } from "./helpers"

// Delete account, from the account menu, in the browser. DELETE /api/account and /api/auth/me are faked; what the
// server deletes is tested in tests/api/account.test.ts against the test database.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const ada = { name: "Ada Lovelace", email: "ada@example.com", picture: null }
const menuButton = (page: Page) => page.getByRole("button", { name: "Account, Ada Lovelace" })
const dialog = (page: Page) => page.getByRole("alertdialog", { name: "Delete your account?" })
const cancel = (page: Page) => dialog(page).getByRole("button", { name: "Cancel" })
const confirmDelete = (page: Page) => dialog(page).getByRole("button", { name: /^(Delete account|Deleting…)$/ })
const deletedLine = (page: Page) => page.getByRole("status").filter({ hasText: "Your account was deleted." })
// The line is on the fresh page Ask loads after deleting: a whole page load, not a change in place.
const NEW_PAGE = 15_000

// Signed in as Ada until the account is deleted; DELETE /api/account answers with `answer`, by default 204.
async function signedIn(page: Page, answer?: (route: Route, attempt: number) => Promise<void>) {
  let me: typeof ada | null = ada
  await fakeMe(page, () => me)
  const deletes: string[] = []
  await page.route("**/api/account", async (route) => {
    deletes.push(route.request().method())
    if (answer) return answer(route, deletes.length)
    me = null
    await route.fulfill({ status: 204 })
  })
  await goHome(page, [reminder("Dentist", "2026-11-19T08:00:00.000Z")])
  return { deletes, signOut: () => (me = null) }
}

async function openDialog(page: Page) {
  await menuButton(page).click()
  await page.getByRole("menuitem", { name: "Delete account" }).click()
  await expect(dialog(page)).toBeVisible()
}

test("Delete account is in the account menu, after Sign out, and opens a dialog that starts on Cancel", async ({ page }) => {
  await signedIn(page)

  await menuButton(page).click()
  await expect(page.getByRole("menuitem")).toHaveText(["Connect Ask to Claude", "Sign out", "Delete account"])
  await page.getByRole("menuitem", { name: "Delete account" }).click()

  await expect(dialog(page)).toBeVisible()
  // In the middle of the screen, both ways.
  const box = (await dialog(page).boundingBox())!
  const screen = page.viewportSize()!
  expect(Math.abs(box.x + box.width / 2 - screen.width / 2)).toBeLessThan(2)
  expect(Math.abs(box.y + box.height / 2 - screen.height / 2)).toBeLessThan(2)
  await expect(dialog(page)).toHaveAccessibleDescription("This permanently deletes your reminders, notes and notification settings. It can't be undone.")
  await expect(cancel(page)).toBeFocused()
  await expect(confirmDelete(page)).toHaveText("Delete account")
  await expect(confirmDelete(page)).toHaveCSS("background-color", "rgb(220, 38, 38)")
})

test("Cancel and Escape change nothing, and focus goes back to the menu's button", async ({ page }) => {
  const { deletes } = await signedIn(page)

  await openDialog(page)
  await cancel(page).click()
  await expect(dialog(page)).toBeHidden()
  await expect(menuButton(page)).toBeFocused()

  await openDialog(page)
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toBeHidden()
  await expect(menuButton(page)).toBeFocused()

  // A press outside doesn't close it either: it waits for an answer.
  await openDialog(page)
  await page.mouse.click(5, 5)
  await expect(dialog(page)).toBeVisible()

  expect(deletes).toEqual([])
  await expect(page.getByText("Ada Lovelace")).toBeVisible()
})

test("Tab stays inside the dialog", async ({ page }) => {
  await signedIn(page)
  await openDialog(page)

  for (let tab = 0; tab < 4; tab++) {
    await page.keyboard.press("Tab")
    expect(await dialog(page).evaluate((element) => element.contains(document.activeElement))).toBe(true)
  }
})

test("Delete account says Deleting… while it works, then signs out and says the account was deleted", async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const { deletes, signOut } = await signedIn(page, async (route) => {
    await held
    signOut()
    await route.fulfill({ status: 204 })
  })
  // This browser's push subscription, faked: it's unsubscribed once the account is gone. Reported out of the page,
  // which reloads.
  const unsubscribed: string[] = []
  await page.exposeFunction("noteUnsubscribed", (endpoint: string) => unsubscribed.push(endpoint))
  await page.addInitScript(() => {
    const subscription = {
      endpoint: "http://127.0.0.1:3311/push/this-browser",
      unsubscribe: async () => {
        await (window as unknown as { noteUnsubscribed: (endpoint: string) => Promise<void> }).noteUnsubscribed(subscription.endpoint)
        return true
      },
    }
    navigator.serviceWorker.getRegistration = async () => ({ pushManager: { getSubscription: async () => subscription } }) as unknown as ServiceWorkerRegistration
  })
  await page.reload()
  await expect(menuButton(page)).toBeVisible()

  await openDialog(page)
  await confirmDelete(page).click()

  await expect(confirmDelete(page)).toHaveText("Deleting…")
  await expect(confirmDelete(page)).toHaveAttribute("aria-disabled", "true")
  // Nothing closes it while it works.
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toBeVisible()

  release()
  await expect(deletedLine(page)).toBeVisible({ timeout: NEW_PAGE })
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
  await expect(menuButton(page)).toHaveCount(0)
  expect(new URL(page.url()).search).toBe("")
  expect(deletes).toEqual(["DELETE"])
  expect(unsubscribed).toEqual(["http://127.0.0.1:3311/push/this-browser"])

  // A reload doesn't say it again.
  await page.reload()
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
  await expect(page.getByText("Your account was deleted.")).toHaveCount(0)
})

test("when it fails, the dialog stays open and says so, still signed in, and trying again works", async ({ page }) => {
  const { deletes, signOut } = await signedIn(page, async (route, attempt) => {
    if (attempt === 1) return route.fulfill({ status: 500, json: { error: "Try again" } })
    signOut()
    await route.fulfill({ status: 204 })
  })

  await openDialog(page)
  await confirmDelete(page).click()

  await expect(dialog(page).getByRole("alert")).toHaveText("Couldn't delete your account. Try again.")
  await expect(dialog(page)).toBeVisible()
  await expect(confirmDelete(page)).toHaveText("Delete account")

  await confirmDelete(page).click()
  await expect(deletedLine(page)).toBeVisible({ timeout: NEW_PAGE })
  expect(deletes).toEqual(["DELETE", "DELETE"])
})

test("by keyboard alone: open the menu, choose Delete account, Tab to it and press Enter", async ({ page }) => {
  await signedIn(page)

  await menuButton(page).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem", { name: "Connect Ask to Claude" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("menuitem", { name: "Delete account" })).toBeFocused()
  await page.keyboard.press("Enter")

  await expect(cancel(page)).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(confirmDelete(page)).toBeFocused()
  await page.keyboard.press("Enter")

  await expect(deletedLine(page)).toBeVisible({ timeout: NEW_PAGE })
})
