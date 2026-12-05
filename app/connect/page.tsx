import type { Metadata } from "next"
import Link from "next/link"
import { ConnectPanel } from "@/components/connect/connect-panel"
import { SiteFooter } from "@/components/site-footer"

export const metadata: Metadata = {
  title: "Connect Ask to Claude · Ask",
  description: "Make a token so an AI assistant like Claude Code, Cursor or VS Code can read and change your reminders.",
}

// Connect Ask to Claude, from the account menu: personal access tokens for AI assistants, and how to use one. The
// page is static, on the calm week's white board like the privacy page; what's signed in is asked from the browser.
export default function Connect() {
  return (
    <main className="mx-auto flex w-full max-w-190 flex-1 flex-col px-4 py-7">
      <Link
        href="/"
        className="inline-flex min-h-11.5 items-center gap-2 self-start rounded-2xl bg-surface px-4 text-[15px] font-semibold text-ink shadow-button outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span aria-hidden="true">←</span> Back to Ask
      </Link>
      <article className="mt-6 rounded-4xl bg-surface px-6 py-8 shadow-board sm:px-10 sm:py-10">
        <h1 className="text-[30px] leading-tight font-semibold tracking-[-0.015em]">Connect Ask to Claude</h1>
        <p className="mt-3 text-[16px] leading-relaxed text-muted">
          Let an AI assistant like Claude Code, Cursor or VS Code list your reminders, add new ones, move them and mark them
          done. It can&apos;t delete any. Make a token for each assistant, and revoke it whenever you like.
        </p>
        <ConnectPanel />
      </article>
      <SiteFooter className="mt-6" />
    </main>
  )
}
