import { db } from "@/lib/db"

// Deletes a signed-in person's account and everything kept for it, in one transaction: all of it goes, or none.
// Reminders (their notes are their descriptions), push subscriptions and the day's question counts hold the account's
// id without a foreign key, so each is deleted by that id; sessions and personal access tokens would go with the user
// anyway, and are deleted here so the list is whole. Nothing else is kept for an account: Ask keeps no Google token, so
// there's none to revoke.
//
// A reminder already waiting in QStash still calls /api/notify at its time. Its claim finds no reminder, so nothing
// is sent (lib/notifications/send.ts).
async function deleteAccount(userId: string) {
  return db.$transaction(async (tx) => {
    const reminders = await tx.reminder.deleteMany({ where: { userId } })
    const subscriptions = await tx.pushSubscription.deleteMany({ where: { ownerId: userId } })
    const usage = await tx.dailyUsage.deleteMany({ where: { subject: userId } })
    const sessions = await tx.session.deleteMany({ where: { userId } })
    const tokens = await tx.personalAccessToken.deleteMany({ where: { userId } })
    await tx.user.delete({ where: { id: userId } })
    return { reminders: reminders.count, subscriptions: subscriptions.count, usage: usage.count, sessions: sessions.count, tokens: tokens.count }
  })
}

export { deleteAccount }
