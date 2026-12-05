import { NextResponse } from "next/server"
import { deleteAccount } from "@/lib/account"
import { fromThisSite, notFromThisSite } from "@/lib/api"
import { sessionCookie, userFrom } from "@/lib/session"

// Deletes the signed-in person's account, from the account menu's Delete account (components/account.tsx). Only from
// Ask's own page, and only for someone signed in: a guest has no account to delete. The browser is a guest again
// afterwards, with its visitor id and none of the account's reminders.
export async function DELETE(request: Request) {
  if (!fromThisSite(request)) return notFromThisSite()
  const user = await userFrom(request)
  if (!user) return Response.json({ error: "Sign in to delete your account" }, { status: 401 })

  await deleteAccount(user.id)
  const response = new NextResponse(null, { status: 204 })
  response.cookies.set(sessionCookie(new URL(request.url).protocol, null))
  return response
}
