import { expect, test, type Page } from "@playwright/test"
import { fakeMe, goHome, reminder } from "./helpers"

// The header's account corner. The sign-in trip itself (Google, the callback, guest reminders moving over) is
// tested in tests/api/auth.test.ts against a fake Google; here the browser only fakes who /api/auth/me says is here.

const ada = { name: "Ada Lovelace", email: "ada@example.com", picture: null }

// Signed in, the account is a menu: Sign out, and Delete account (e2e/delete-account.spec.ts).
async function signOut(page: Page) {
  await page.getByRole("button", { name: /^Account, / }).click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
}

test("a guest sees Sign in with Google, which starts the trip to Google", async ({ page }) => {
  await fakeMe(page, () => null)
  await goHome(page)
  const signIn = page.getByRole("link", { name: "Sign in with Google" })
  await expect(signIn).toBeVisible()
  await expect(signIn).toHaveAttribute("href", "/api/auth/signin/google")
  await expect(page.getByRole("button", { name: /^Account, / })).toHaveCount(0)
  await expect(page.getByText("Delete account")).toHaveCount(0)
})

test("someone signed in sees their name, and Sign out makes them a guest again", async ({ page }) => {
  let me: typeof ada | null = ada
  await fakeMe(page, () => me)
  const signOuts: string[] = []
  await page.route("**/api/auth/signout", async (route) => {
    signOuts.push(route.request().method())
    me = null
    await route.fulfill({ status: 204 })
  })
  await goHome(page, [reminder("Dentist", "2026-11-19T08:00:00.000Z")])

  await expect(page.getByText("Ada Lovelace")).toBeVisible()
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toHaveCount(0)

  await expect(page.getByRole("button", { name: "Account, Ada Lovelace" })).toBeVisible()
  await signOut(page)
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
  expect(signOuts).toEqual(["POST"])
})

test("a sign-in that failed says so once, and the address loses ?signin=failed", async ({ page }) => {
  await fakeMe(page, () => null)
  await goHome(page)
  await page.goto("/?signin=failed")
  await expect(page.getByRole("status").filter({ hasText: "Couldn't sign in with Google. Try again." })).toBeVisible()
  await expect(page).toHaveURL(/\/$/)

  await page.reload()
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
  await expect(page.getByText("Couldn't sign in with Google")).toHaveCount(0)
})

test("when Ask can't check who's signed in, it says so with Try again, never Sign in", async ({ page }) => {
  let answers = 0
  await page.route("**/api/auth/me", async (route) => {
    answers++
    if (answers === 1) return route.fulfill({ status: 500, json: { error: "Database unavailable" } })
    await route.fulfill({ json: { user: ada } })
  })
  await goHome(page)

  await expect(page.getByRole("status").filter({ hasText: "Ask couldn't check whether you're signed in." })).toBeVisible()
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toHaveCount(0)

  await page.getByRole("button", { name: "Try again" }).click()
  await expect(page.getByText("Ada Lovelace")).toBeVisible()
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0)
})

test("a sign-out that fails says so, stays signed in without reloading, and Sign out tries again", async ({ page }) => {
  let me: typeof ada | null = ada
  await fakeMe(page, () => me)
  let attempts = 0
  await page.route("**/api/auth/signout", async (route) => {
    attempts++
    if (attempts === 1) return route.fulfill({ status: 500 })
    me = null
    await route.fulfill({ status: 204 })
  })
  await goHome(page)
  // Gone after a reload: it shows whether the page reloaded.
  await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true))

  await signOut(page)

  await expect(page.getByRole("alert").filter({ hasText: "Ask couldn't sign you out. Try again." })).toBeVisible()
  await expect(page.getByText("Ada Lovelace")).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true)

  await signOut(page)
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible()
  expect(attempts).toBe(2)
})
