"use client"

import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { CategoryDot } from "@/components/week/category-look"
import { whenOf } from "@/components/week/days"
import type { ReminderJson } from "@/lib/reminders"
import { AddToCalendar } from "./calendar-link"
import { toggleDone } from "./done"
import { CheckIcon } from "./icons"

// A reminder that can't be edited, opened from its card: one already sent, or not, or one marked done. It shows what
// the reminder is, and offers only Mark done or Mark not done.
const pill = "shrink-0 rounded-lg px-1.75 py-px text-[12px] font-semibold"

function ReminderView({ reminder, onDoneChanged }: { reminder: ReminderJson; onDoneChanged: (reminder: ReminderJson) => void }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const done = Boolean(reminder.done_at)

  async function markDone() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    const result = await toggleDone(reminder)
    setBusy(false)
    if (result.ok) onDoneChanged(result.reminder)
    else setProblem(result.problem)
  }

  return (
    <div className="flex flex-col gap-5 px-5 pt-1 pb-3">
      <div className="flex flex-col gap-1.5">
        <p className="flex min-w-0 items-center gap-2 text-[17px] font-semibold">
          {done ? <CheckIcon strokeWidth="2.25" className="size-4 shrink-0" /> : <CategoryDot category={reminder.category} className="size-2.5" />}
          <span className={`min-w-0 wrap-break-word ${done ? "text-muted" : ""}`}>{reminder.title}</span>
        </p>
        <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-muted">
          {whenOf(reminder)}
          {done ? (
            <span className={`${pill} bg-soft text-ink`}>Done</span>
          ) : reminder.status === "sent" ? (
            <span className={`${pill} bg-sent text-sent-ink`}>Sent</span>
          ) : reminder.status === "failed" ? (
            <span className={`${pill} bg-failed text-failed-ink`}>Not sent</span>
          ) : null}
        </p>
        {reminder.description && <p className="text-[15px] font-medium whitespace-pre-wrap text-ink">{reminder.description}</p>}
      </div>
      {/* Mark done comes first, so the bar opens on it: the dialog focuses the first thing it can. */}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={markDone}
          disabled={busy}
          focusableWhenDisabled
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-strong px-6 text-[15px] font-semibold text-on-strong outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent data-disabled:opacity-70"
        >
          {!done && <CheckIcon className="size-4 shrink-0" />}
          {done ? "Mark not done" : "Mark done"}
        </Button>
        <AddToCalendar reminder={reminder} />
      </div>
      {problem && (
        <p role="alert" data-problem="" className="text-[13px] font-semibold text-error">
          {problem}
        </p>
      )}
    </div>
  )
}

// Whether a reminder opens in this view rather than the form.
const readOnly = (reminder: ReminderJson) => reminder.status !== "pending" || Boolean(reminder.done_at)

export { readOnly, ReminderView }
