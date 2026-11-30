"use client"

import { useEffect, useState } from "react"
import type { ReminderJson } from "@/lib/reminders"
import { movedDueAt } from "./moves"

type WeekState = { status: "loading" } | { status: "error" } | { status: "ready"; reminders: ReminderJson[] }

type Moved = { ok: true; reminder: ReminderJson } | { ok: false; reason: string }

const UNREACHABLE = "Ask couldn't reach the server. Check your connection and try again."

// One value for a week still loading, so effects that watch the state don't run on every render.
const LOADING: WeekState = { status: "loading" }

// The server's reason for a refusal: a field's problem, like "Pick a time in the future", or its error.
function reasonIn(body: unknown) {
  const { issues, error } = (body ?? {}) as { issues?: { message: string }[]; error?: string }
  return issues?.[0]?.message ?? error ?? "Ask couldn't move this reminder. Try again."
}

// The reminders of the week shown, `weekStart` its Monday: this week, another the person went to, or a new week
// the clock has moved into. Each week's answer is kept with the week it's for, and the reminders shown are only
// ever the shown week's: until its own answer comes, it's loading, so a fast click never shows another week's.
function useWeek(timezone: string | null, weekStart: string | null) {
  const [loaded, setLoaded] = useState<{ week: string | null; state: WeekState }>({ week: null, state: { status: "loading" } })
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  const state: WeekState = loaded.week === weekStart ? loaded.state : LOADING

  useEffect(() => {
    if (!timezone) return
    const request = new AbortController()
    const date = weekStart ? `&date=${weekStart}` : ""
    fetch(`/api/week?timezone=${encodeURIComponent(timezone)}${date}`, { signal: request.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body: { reminders: ReminderJson[] }) => setLoaded({ week: weekStart, state: { status: "ready", reminders: body.reminders } }))
      .catch(() => {
        if (!request.signal.aborted) setLoaded({ week: weekStart, state: { status: "error" } })
      })
    return () => request.abort()
  }, [timezone, weekStart, attempt])

  const retry = () => {
    setLoaded((current) => ({ ...current, state: { status: "loading" } }))
    setAttempt((count) => count + 1)
  }

  // Puts a reminder in the week, replacing its old copy, or takes it out when it no longer belongs there.
  // Before the week has loaded there's nothing to change, so the week loads again and arrives with it.
  const put = (reminder: ReminderJson, inWeek: boolean) => {
    if (state.status !== "ready") return retry()
    setLoaded((current) => {
      if (current.week !== weekStart || current.state.status !== "ready") return current
      const others = current.state.reminders.filter((other) => other.id !== reminder.id)
      return { week: current.week, state: { status: "ready", reminders: inWeek ? [...others, reminder] : others } }
    })
  }

  const lock = (id: string, locked: boolean) =>
    setSaving((current) => {
      const next = new Set(current)
      if (locked) next.add(id)
      else next.delete(id)
      return next
    })

  // A card dragged to another day shows there at once and saves straight away. If the server refuses, or can't
  // be reached, it goes back where it was. Until the answer comes, the card can't be picked up again.
  const move = async (reminder: ReminderJson, day: string): Promise<Moved> => {
    if (!timezone) return { ok: false, reason: UNREACHABLE }
    const due_at = movedDueAt(reminder, day, timezone).toISOString()
    put({ ...reminder, due_at }, true)
    lock(reminder.id, true)
    try {
      const response = await fetch(`/api/reminders/${encodeURIComponent(reminder.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ due_at }),
      })
      const body = await response.json().catch(() => null)
      if (response.ok) {
        put(body as ReminderJson, true)
        return { ok: true, reminder: body as ReminderJson }
      }
      put(reminder, true)
      return { ok: false, reason: reasonIn(body) }
    } catch {
      put(reminder, true)
      return { ok: false, reason: UNREACHABLE }
    } finally {
      lock(reminder.id, false)
    }
  }

  return { state, retry, put, move, saving }
}

export { useWeek, type Moved, type WeekState }
