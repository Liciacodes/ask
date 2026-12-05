import { expect, test, type Page, type Route } from "@playwright/test"
import type { AccessTokenJson } from "@/lib/access-tokens"
import { fakeMe, goHome } from "./helpers"

// Connect Ask to Claude, in the browser: making a token, seeing it once, revoking it. /api/auth/me and /api/tokens are
// faked; what the server keeps is tested in tests/api/tokens.test.ts, and /api/mcp in tests/api/mcp.test.ts.

test.use({ timezoneId: "Africa/Lagos", locale: "en-GB" })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T10:20:00+01:00"))
})

const ada = { name: "Ada Lovelace", email: "ada@example.com", picture: null }
const TOKEN = `ask_pat_Xy3k${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 39)}`

const saved = (name: string, extra: Partial<AccessTokenJson> = {}): AccessTokenJson => ({
  id: crypto.randomUUID(),
  name,
  prefix: "ask_pat_Pq7R",
  created_at: "2026-11-10T09:00:00.000Z",
  last_used_at: null,
  ...extra,
})

// Answers /api/tokens as the server does, from a list in the test. `answer` can answer a POST or DELETE its own way.
async function fakeTokens(page: Page, start: AccessTokenJson[] = [], answer?: (route: Route) => Promise<void>) {
  const tokens = [...start]
  const requests: string[] = []
  await page.route("**/api/tokens", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { tokens } })
    const { name } = route.request().postDataJSON() as { name: string }
    requests.push(`POST ${name}`)
    if (answer) return answer(route)
    const record = saved(name, { prefix: TOKEN.slice(0, 12), created_at: "2026-11-18T09:20:00.000Z" })
    tokens.unshift(record)
    await route.fulfill({ status: 201, json: { token: TOKEN, ...record } })
  })
  await page.route("**/api/tokens/*", async (route) => {
    const id = route.request().url().split("/").pop()!
    requests.push(`${route.request().method()} ${id}`)
    if (answer) return answer(route)
    tokens.splice(tokens.findIndex((token) => token.id === id), 1)
    await route.fulfill({ status: 204 })
  })
  return requests
}

async function goConnect(page: Page) {
  await page.goto("/connect")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Connect Ask to Claude")
}

const nameField = (page: Page) => page.getByRole("textbox", { name: "Token name" })
const createButton = (page: Page) => page.getByRole("button", { name: /^(Create token|Creating…)$/ })
const tokenList = (page: Page) => page.getByRole("list", { name: "Your tokens" })
const newToken = (page: Page) => page.getByRole("region", { name: /^Your new token/ })
const dialog = (page: Page) => page.getByRole("alertdialog")
const menuButton = (page: Page) => page.getByRole("button", { name: "Account, Ada Lovelace" })

test("the account menu has Connect Ask to Claude, a link to the page", async ({ page }) => {
  await fakeMe(page, () => ada)
  await fakeTokens(page)
  await goHome(page)

  await menuButton(page).click()
  await expect(page.getByRole("menuitem")).toHaveText(["Connect Ask to Claude", "Sign out", "Delete account"])
  await expect(page.getByRole("menuitem", { name: "Connect Ask to Claude" })).toHaveAttribute("href", "/connect")
  await page.getByRole("menuitem", { name: "Connect Ask to Claude" }).click()

  await expect(page).toHaveURL(/\/connect$/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Connect Ask to Claude")
  await expect(page.getByText("No tokens yet.")).toBeVisible()
})

test("by keyboard: open the menu, and Enter on Connect Ask to Claude opens the page", async ({ page }) => {
  await fakeMe(page, () => ada)
  await fakeTokens(page)
  await goHome(page)

  await menuButton(page).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem", { name: "Connect Ask to Claude" })).toBeFocused()
  await page.keyboard.press("Enter")

  await expect(page).toHaveURL(/\/connect$/)
})

test("a new token is shown once, with Copy and the commands filled in, and a reload leaves only its prefix", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await fakeMe(page, () => ada)
  const requests = await fakeTokens(page)
  await goConnect(page)

  await nameField(page).fill("Claude Code")
  await createButton(page).click()

  await expect(newToken(page)).toBeVisible()
  await expect(newToken(page).getByRole("heading")).toHaveText("Your new token: Claude Code")
  await expect(newToken(page)).toContainText("Copy this now. You won't see it again.")
  await expect(newToken(page).getByTestId("new-token")).toHaveText(TOKEN)
  await expect(nameField(page)).toHaveValue("")
  expect(requests).toEqual(["POST Claude Code"])

  // Copy has focus, ready to copy.
  const copy = newToken(page).getByRole("button", { name: "Copy the token" })
  await expect(copy).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(newToken(page).getByRole("button", { name: "Copy the token: copied" })).toHaveText("Copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TOKEN)

  // The commands carry the new token.
  const url = `${new URL(page.url()).origin}/api/mcp`
  await expect(page.getByText(`claude mcp add --transport http ask ${url} --header "Authorization: Bearer ${TOKEN}"`)).toBeVisible()

  // The list has it by name and prefix.
  await expect(tokenList(page).getByRole("listitem")).toHaveCount(1)
  await expect(tokenList(page)).toContainText("Claude Code")
  await expect(tokenList(page)).toContainText("ask_pat_Xy3k… · Created 18 Nov 2026 · Never used")

  await page.reload()
  await expect(tokenList(page)).toContainText("ask_pat_Xy3k…")
  await expect(newToken(page)).toHaveCount(0)
  expect(await page.content()).not.toContain(TOKEN)
  await expect(page.getByText(`claude mcp add --transport http ask ${url} --header "Authorization: Bearer <token>"`)).toBeVisible()
})

test("Done puts the new token away, and focus goes back to the name field", async ({ page }) => {
  await fakeMe(page, () => ada)
  await fakeTokens(page)
  await goConnect(page)

  await nameField(page).fill("Cursor")
  await page.keyboard.press("Enter")
  await expect(newToken(page)).toBeVisible()
  await newToken(page).getByRole("button", { name: "Done" }).click()

  await expect(newToken(page)).toHaveCount(0)
  expect(await page.content()).not.toContain(TOKEN)
  await expect(nameField(page)).toBeFocused()
})

test("the list shows each token's name, prefix, when it was made and last used", async ({ page }) => {
  await fakeMe(page, () => ada)
  await fakeTokens(page, [saved("Cursor", { prefix: "ask_pat_Ab12", last_used_at: "2026-11-17T14:05:00.000Z" }), saved("VS Code")])
  await goConnect(page)

  const items = tokenList(page).getByRole("listitem")
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText("Cursor")
  await expect(items.nth(0)).toContainText("ask_pat_Ab12… · Created 10 Nov 2026 · Last used 17 Nov 2026, 15:05")
  await expect(items.nth(1)).toContainText("VS Code")
  await expect(items.nth(1)).toContainText("Never used")
})

test("Revoke asks first, starting on Cancel; Cancel and Escape change nothing", async ({ page }) => {
  await fakeMe(page, () => ada)
  const cursor = saved("Cursor")
  const requests = await fakeTokens(page, [cursor])
  await goConnect(page)
  const revoke = page.getByRole("button", { name: "Revoke Cursor" })

  await revoke.click()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page)).toHaveAccessibleName("Revoke “Cursor”?")
  await expect(dialog(page)).toHaveAccessibleDescription("Any assistant using it stops working with Ask at once. This can't be undone.")
  await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeFocused()
  await dialog(page).getByRole("button", { name: "Cancel" }).click()
  await expect(dialog(page)).toBeHidden()
  await expect(revoke).toBeFocused()

  await revoke.click()
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toBeHidden()

  expect(requests).toEqual([])
  await expect(tokenList(page).getByRole("listitem")).toHaveCount(1)
})

test("Revoke removes the token, and focus goes to the name field", async ({ page }) => {
  await fakeMe(page, () => ada)
  const cursor = saved("Cursor")
  const vsCode = saved("VS Code")
  const requests = await fakeTokens(page, [cursor, vsCode])
  await goConnect(page)

  await page.getByRole("button", { name: "Revoke Cursor" }).click()
  await dialog(page).getByRole("button", { name: "Revoke" }).click()

  await expect(dialog(page)).toBeHidden()
  expect(requests).toEqual([`DELETE ${cursor.id}`])
  await expect(tokenList(page).getByRole("listitem")).toHaveCount(1)
  await expect(tokenList(page)).toContainText("VS Code")
  await expect(nameField(page)).toBeFocused()
})

test("revoking the token just made puts it away too", async ({ page }) => {
  await fakeMe(page, () => ada)
  await fakeTokens(page)
  await goConnect(page)

  await nameField(page).fill("Claude Code")
  await createButton(page).click()
  await expect(newToken(page)).toBeVisible()
  await page.getByRole("button", { name: "Revoke Claude Code" }).click()
  await dialog(page).getByRole("button", { name: "Revoke" }).click()

  await expect(newToken(page)).toHaveCount(0)
  await expect(page.getByText("No tokens yet.")).toBeVisible()
  expect(await page.content()).not.toContain(TOKEN)
})

test("when revoking fails, the dialog stays open and says so", async ({ page }) => {
  await fakeMe(page, () => ada)
  await fakeTokens(page, [saved("Cursor")], (route) => route.fulfill({ status: 500, json: { error: "Try again" } }))
  await goConnect(page)

  await page.getByRole("button", { name: "Revoke Cursor" }).click()
  await dialog(page).getByRole("button", { name: "Revoke" }).click()

  await expect(dialog(page).getByRole("alert")).toHaveText("Couldn't revoke the token. Try again.")
  await expect(dialog(page)).toBeVisible()
  await expect(tokenList(page).getByRole("listitem")).toHaveCount(1)
})

test("a token needs a name, and the server's refusal is shown under the field", async ({ page }) => {
  await fakeMe(page, () => ada)
  const requests = await fakeTokens(page, [], (route) =>
    route.fulfill({ status: 409, json: { error: "You have 10 tokens. Revoke one first." } })
  )
  await goConnect(page)

  await createButton(page).click()
  await expect(page.getByText("Name the token, like Claude Code")).toBeVisible()
  expect(requests).toEqual([])

  await nameField(page).fill("One more")
  await createButton(page).click()
  await expect(page.getByText("You have 10 tokens. Revoke one first.")).toBeVisible()
  await expect(newToken(page)).toHaveCount(0)
})

test("a guest is asked to sign in, and sees no tokens", async ({ page }) => {
  await fakeMe(page, () => null)
  const asked: string[] = []
  await page.route("**/api/tokens**", (route) => {
    asked.push(route.request().url())
    return route.fulfill({ status: 401, json: { error: "Sign in" } })
  })
  await goConnect(page)

  await expect(page.getByText("Sign in with Google to connect Ask to Claude.")).toBeVisible()
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toHaveAttribute("href", "/api/auth/signin/google")
  await expect(nameField(page)).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Your tokens" })).toHaveCount(0)
  expect(asked).toEqual([])
})
