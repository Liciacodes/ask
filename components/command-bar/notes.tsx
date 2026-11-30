"use client"

import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@ui-sdk/react/command"
import { useEffect, useState } from "react"
import { CategoryDot } from "@/components/week/category-look"
import { whenOf } from "@/components/week/days"
import type { ReminderJson } from "@/lib/reminders"
import { NoteAddIcon, NotesIcon } from "./icons"
import { fieldRow, fieldText } from "./styles"

// Show notes: the reminders that have a note, latest made first, in the bar. Typing filters by title or note; the
// arrow keys and Enter work as in the menu. With no notes yet, it says so and offers Add note.

const ADD_NOTE = "add-note"

type Loaded = { status: "loading" } | { status: "error" } | { status: "ready"; notes: ReminderJson[] }

const row =
  "group flex cursor-default flex-col gap-0.5 rounded-2xl px-3 py-2 data-highlighted:bg-selected"

type NotesProps = { onChoose: (reminder: ReminderJson) => void; onAddNote: () => void }

function Notes({ onChoose, onAddNote }: NotesProps) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" })

  useEffect(() => {
    const request = new AbortController()
    fetch("/api/notes", { signal: request.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body: { reminders: ReminderJson[] }) => setLoaded({ status: "ready", notes: body.reminders }))
      .catch(() => {
        if (!request.signal.aborted) setLoaded({ status: "error" })
      })
    return () => request.abort()
  }, [])

  const notes = loaded.status === "ready" ? loaded.notes : []
  const none = loaded.status === "ready" && notes.length === 0

  return (
    <Command
      filter="contains"
      autoHighlight
      loop
      onAction={(value) => {
        if (value === ADD_NOTE) return onAddNote()
        const reminder = notes.find((note) => note.id === value)
        if (reminder) onChoose(reminder)
      }}
    >
      <div className={fieldRow}>
        <NotesIcon className="size-4.5 shrink-0 text-ink" />
        <CommandInput autoFocus aria-label="Search notes" placeholder="Search notes" className={fieldText} />
      </div>
      {loaded.status === "loading" && <p className="px-5 py-3 text-[15px] text-muted">Loading notes…</p>}
      {loaded.status === "error" && (
        <p role="alert" className="px-5 py-3 text-[14px] font-semibold text-error">
          Ask couldn&apos;t load your notes. Close the bar and try again.
        </p>
      )}
      {none && <p className="px-5 pt-1 pb-2 text-[15px] text-muted">No reminders have notes yet.</p>}
      {!none && loaded.status === "ready" && (
        // Always there, as a live region, and empty while notes match: it takes room only when it speaks.
        <CommandEmpty className="px-5 py-5 text-[15px] text-muted empty:p-0">No notes match.</CommandEmpty>
      )}
      <CommandList aria-label="Notes" className="flex max-h-[min(360px,50vh)] flex-col gap-0.5 overflow-y-auto px-2">
        {none ? (
          <CommandItem value={ADD_NOTE} className="group flex min-h-11 cursor-default items-center gap-3 rounded-2xl px-3 py-2.5 text-[15px] font-semibold data-highlighted:bg-selected">
            <NoteAddIcon className="shrink-0 text-muted group-data-highlighted:text-ink" />
            Add note
          </CommandItem>
        ) : (
          notes.map((note) => (
            <CommandItem
              key={note.id}
              value={note.id}
              label={note.title}
              keywords={[note.description ?? ""]}
              aria-label={`${note.title}, ${whenOf(note)}, note: ${note.description}`}
              className={row}
            >
              <span className="flex min-w-0 items-center gap-2">
                <CategoryDot category={note.category} />
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{note.title}</span>
                <span className="shrink-0 text-[13px] font-medium text-muted tabular-nums">{whenOf(note)}</span>
              </span>
              <span className="truncate pl-4 text-[13px] font-medium text-muted">{note.description}</span>
            </CommandItem>
          ))
        )}
      </CommandList>
    </Command>
  )
}

export { Notes }
