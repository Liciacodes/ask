import { db } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { visitorFrom } from "@/lib/visitor"

// How owners are told apart, in one place. An owner is an account's id or a guest's visitor id. Both are random
// UUIDs, and a visitor id comes from a cookie the browser could have changed, so a visitor id that is an account's
// id is never trusted: it doesn't make that browser the account (guestFrom), and nothing of the account moves
// (moveGuestToAccount). Account ids never reach the browser, so this guards against a forged cookie.

// `client` is the database, or a transaction to check inside it.
async function isAccountId(client: Prisma.TransactionClient, id: string) {
  return (await client.user.findUnique({ where: { id }, select: { id: true } })) !== null
}

// This browser's guest id, or null when it has none, or when its "visitor id" is an account's.
async function guestFrom(request: Request) {
  const visitor = visitorFrom(request)
  if (!visitor || (await isAccountId(db, visitor))) return null
  return visitor
}

// The one place a guest's things become an account's when they sign in: their reminders and their browsers' push
// subscriptions. Anything else an owner gets later belongs here too. It checks again, inside the transaction, that
// the guest id isn't an account's, and then moves nothing.
async function moveGuestToAccount(tx: Prisma.TransactionClient, visitor: string, userId: string) {
  if (visitor === userId || (await isAccountId(tx, visitor))) return
  await tx.reminder.updateMany({ where: { userId: visitor }, data: { userId } })
  await tx.pushSubscription.updateMany({ where: { ownerId: visitor }, data: { ownerId: userId } })
}

export { guestFrom, isAccountId, moveGuestToAccount }
