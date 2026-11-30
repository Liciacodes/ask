import { NextResponse } from "next/server"
import { signInFinish, type GoogleProfile } from "@/lib/google"
import { guestFrom } from "@/lib/owner-move"
import { sessionCookie, signIn, signInCookie, signInCookieFrom } from "@/lib/session"

// Google sends the browser back here. The state must match the one we set, the code is swapped for the person's
// ID token, and then this browser's guest reminders move to their account and a session starts. Anything wrong,
// even after Google said yes, goes back to the page with ?signin=failed, signed in as nobody new. The sign-in
// cookie is always cleared, and the session cookie is set only once the session is saved.
export async function GET(request: Request) {
  const url = new URL(request.url)
  const [state, verifier] = signInCookieFrom(request)?.split(".") ?? []
  const code = url.searchParams.get("code")

  let profile: GoogleProfile | null = null
  if (state && verifier && code && url.searchParams.get("state") === state) {
    try {
      profile = await signInFinish(url.origin, code, verifier)
    } catch {
      profile = null
    }
  }

  let token: string | null = null
  if (profile) {
    try {
      // A visitor cookie holding an account's id is no guest: nothing of that account moves (lib/owner-move.ts).
      token = await signIn(profile, await guestFrom(request))
    } catch (error) {
      console.error("Sign-in failed after Google's answer:", error)
      token = null
    }
  }

  const response = NextResponse.redirect(new URL(token ? "/" : "/?signin=failed", url))
  response.cookies.set(signInCookie(url.protocol, null))
  if (token) response.cookies.set(sessionCookie(url.protocol, token))
  return response
}
