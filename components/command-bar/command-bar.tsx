"use client"

import { sourceOf } from "@ui-sdk/core"
import { createParts } from "@ui-sdk/react/primitive"
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { flushSync } from "react-dom"
import type { ReminderJson } from "@/lib/reminders"
import { commands, type Command } from "./commands"
import { Conversation, wording } from "./conversation"
import { Notes } from "./notes"
import { AskIcon, BellIcon, SparkleIcon } from "./icons"
import { ASK, commandBar, createCommandBarController } from "./primitive"
import { ReminderForm } from "./reminder-form"
import { readOnly, ReminderView } from "./reminder-view"
import { fieldRow, fieldText } from "./styles"
import { useAgent, type Agent, type Done, type Proposal } from "./use-agent"
import { playSwap, snapshot, type Snapshot } from "./view-swap"

const parts = createParts(commandBar, {
  root: "div",
  shortcut: "kbd",
  trigger: "button",
  backdrop: "div",
  content: "div",
  title: "h2",
  panel: "div",
  input: "input",
  list: "div",
  item: "div",
  empty: "p",
})

const keycap =
  "inline-grid min-w-5 place-items-center rounded-lg border border-b-2 border-line bg-surface px-1.5 py-1 font-sans text-[12px] leading-none font-semibold text-ink"

type Hint = readonly [keys: readonly string[], action: string]

const hints = {
  list: [
    [["↑", "↓"], "move"],
    [["↵"], "choose"],
    [["esc"], "close"],
  ],
  reminder: [
    [["↵"], "save"],
    [["tab"], "next field"],
    [["esc"], "back"],
  ],
  notes: [
    [["↑", "↓"], "move"],
    [["↵"], "open"],
    [["esc"], "back"],
  ],
} satisfies Record<string, Hint[]>

type View = keyof typeof hints | "conversation"

// A reminder that can't be edited, opened from its card: Enter presses its one button.
const viewHints = (reminder: ReminderJson): Hint[] => [
  [["↵"], reminder.done_at ? "mark not done" : "mark done"],
  [["esc"], "close"],
]

// What Enter and Esc do right now in the conversation, and where the week shows the card. Nothing while an action
// you approved is running.
function conversationHints(agent: Agent, dashedHint: string | undefined): Hint[] {
  if (agent.waiting) {
    const words = wording[agent.waiting.preview.action]
    return [
      [["↵"], words.approve.toLowerCase()],
      [["esc"], words.decline.toLowerCase()],
      ...(dashedHint ? [[[], dashedHint] as const] : []),
    ]
  }
  if (agent.saving) return []
  if (agent.busy) return [[["esc"], "stop"]]
  return [
    [["↵"], "send"],
    [["esc"], "back"],
  ]
}

type CommandBarProps = {
  // `from` is where the bar's card was on screen, for the saved reminder to fly from. Null for a save that finished
  // after its form closed: then there's nothing to fly from.
  onReminderSaved?: (reminder: ReminderJson, from: DOMRect | null) => void
  // An action you approved in a conversation, once the server has carried it out.
  onAgentDone?: (done: Done) => void
  onChoose?: (command: Command) => void
  // The action waiting on a card in the open conversation, or saving after your yes; null when there's none.
  onProposal?: (proposal: Proposal | null) => void
  onOpenChange?: (open: boolean) => void
  // Where the week shows the waiting card, for the hint line, like "the dashed card on Friday shows where it will go".
  dashedHint?: string
  // A reminder opened from the week and saved with "Save changes".
  onReminderChanged?: (reminder: ReminderJson) => void
  // ...or deleted for good from the same form.
  onReminderDeleted?: (reminder: ReminderJson) => void
  // ...or marked done, or not done.
  onReminderDone?: (reminder: ReminderJson) => void
  // A reminder chosen in Show notes: the page shows its week. The bar opens it to edit when it can be edited.
  onNoteChosen?: (reminder: ReminderJson) => void
  // `edit(reminder)` opens the bar straight to the form, filled in with that reminder.
  ref?: Ref<CommandBarHandle>
  children?: ReactNode
  className?: string
}

type CommandBarHandle = { edit: (reminder: ReminderJson) => void }

const ignore = () => {}

function CommandBar({
  onChoose,
  onReminderSaved,
  onAgentDone = ignore,
  onProposal = ignore,
  onOpenChange = ignore,
  dashedHint,
  onReminderChanged = ignore,
  onReminderDeleted = ignore,
  onReminderDone = ignore,
  onNoteChosen = ignore,
  ref,
  children,
  className,
}: CommandBarProps) {
  const [bar] = useState(createCommandBarController)
  const [view, setView] = useState<View>("list")
  const [open, setOpen] = useState(false)
  const agent = useAgent(onAgentDone)
  // The reminder the form is editing, if it was opened from the week. The ref is read as the bar opens.
  const [editing, setEditing] = useState<ReminderJson | null>(null)
  const toEdit = useRef<ReminderJson | null>(null)
  // Each time the form opens is a session of its own. A save or delete belongs to the session that started it: when
  // it finishes after that session ended (the bar closed, or another form opened), it still reaches the week, but
  // it never closes the bar on a later session. The state is the number the form's callbacks keep; the ref is the
  // session open now.
  const [formSession, setFormSession] = useState(0)
  const liveSession = useRef(0)
  // Add note opens the form at its Note field; everything else at the title.
  const [firstField, setFirstField] = useState<"title" | "note">("title")
  const startFormSession = (field: "title" | "note" = "title") => {
    liveSession.current += 1
    setFormSession(liveSession.current)
    setFirstField(field)
  }
  useImperativeHandle(ref, () => ({
    edit: (reminder) => {
      toEdit.current = reminder
      bar.setOpen(true, { reason: "imperative" })
    },
  }))

  // Only a card you can see counts: with the bar closed, or back at the list, the week shows nothing.
  // A new object each render: whoever listens keeps the one they have while its id stays the same.
  const proposal = open && view === "conversation" ? agent.proposal : undefined
  useEffect(() => onProposal(proposal ?? null), [proposal, onProposal])
  useEffect(() => onOpenChange(open), [open, onOpenChange])
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const paper = useRef<HTMLDivElement>(null)
  const footer = useRef<HTMLDivElement>(null)
  const hintRow = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLDivElement>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const leaving = useRef<Snapshot | null>(null)
  const stopSwap = useRef<(() => void) | null>(null)

  // Marked done or not done from the form or the view. From a session that has ended, the week shows it and the bar
  // stays as it is now.
  const doneChanged = (reminder: ReminderJson) => {
    if (formSession !== liveSession.current) return onReminderDone(reminder)
    if (root.current) root.current.dataset.closing = "saved"
    onReminderDone(reminder)
    bar.close()
  }

  const swapTo = (next: View) => {
    if (paper.current && footer.current && current.current) {
      leaving.current = snapshot({ paper: paper.current, footer: footer.current, view: current.current })
    }
    stopSwap.current?.()
    stopSwap.current = null
    setView(next)
  }

  const jumpTo = (next: View) => {
    stopSwap.current?.()
    stopSwap.current = null
    leaving.current = null
    setView(next)
  }

  useLayoutEffect(() => {
    const copy = leaving.current
    leaving.current = null
    if (!copy || !panel.current || !paper.current || !footer.current || !hintRow.current || !current.current) return
    stopSwap.current = playSwap(
      { panel: panel.current, paper: paper.current, footer: footer.current, hints: hintRow.current, view: current.current },
      copy
    )
  }, [view])

  return (
    <parts.Root
      ref={root}
      controller={bar}
      className={className}
      // The trigger opens the bar on a touch focused on the bar itself, so no keyboard appears. A tap on Ask anything
      // should open it ready to type, and iOS raises the keyboard only for a focus() made while the tap is handled.
      // So the tap opens it here instead, as the controller (its own focus then goes to the search, too), renders it
      // at once, and focuses the search before the handler returns.
      onClickCapture={(event) => {
        const trigger = (event.target as Element).closest("[data-slot='command-bar-trigger']")
        if (!trigger || open || sourceOf(event.nativeEvent) !== "touch") return
        event.stopPropagation()
        bar.setOpen(true, { reason: "trigger-press" })
        flushSync(() => {})
        searchField.current?.focus()
      }}
      onOpenChange={(open, details) => {
        if (open) {
          delete root.current?.dataset.closing
          agent.reset()
          // Opened from a card in the week: straight to the form, filled in.
          startFormSession()
          setEditing(toEdit.current)
          jumpTo(toEdit.current ? "reminder" : "list")
          toEdit.current = null
          setOpen(true)
          return
        }
        // Esc on a reminder opened from the week closes the bar, back to its card.
        if (view === "reminder" && details.reason === "escape-key" && !editing) {
          details.cancel()
          swapTo("list")
          return
        }
        // Esc in Show notes goes back to the menu, once the search is clear.
        if (view === "notes" && details.reason === "escape-key") {
          details.cancel()
          swapTo("list")
          return
        }
        // Esc answers a waiting card with no, stops a reply still arriving, and otherwise goes back to the list.
        if (view === "conversation" && details.reason === "escape-key") {
          details.cancel()
          if (agent.waiting) agent.answer(false)
          else if (agent.saving) return
          else if (agent.busy) agent.stop()
          else swapTo("list")
          return
        }
        setOpen(false)
        // After a save the bar fades out showing the form, so it stays put until the next open.
        if (root.current?.dataset.closing !== "saved") jumpTo("list")
      }}
      onChoose={(value, details) => {
        if (value === "create-reminder" || value === "add-note") {
          details.cancel()
          setEditing(null)
          startFormSession(value === "add-note" ? "note" : "title")
          swapTo("reminder")
          return
        }
        if (value === "show-notes") {
          details.cancel()
          swapTo("notes")
          return
        }
        const command = commands.find((item) => item.value === value)
        if (command) onChoose?.(command)
      }}
      onAsk={(question) => {
        agent.ask(question)
        swapTo("conversation")
      }}
    >
      {children}
      {/* The bar sits at the foot of the screen with no veil, so the week stays in view while you ask. */}
      <parts.Backdrop data-bar-layer="" className="fixed inset-0 m-0 size-auto max-h-none max-w-none border-0 bg-transparent p-0" />
      <parts.Content
        data-bar-layer=""
        className="fixed inset-x-0 top-auto bottom-7 mx-auto my-0 h-fit w-[min(600px,calc(100vw-32px))] border-0 bg-transparent p-0 text-left text-ink max-sm:bottom-0 max-sm:w-full"
      >
        {/* Docked at the bottom, the bar grows upward, so its card scales from its bottom edge. */}
        <div
          ref={paper}
          data-paper=""
          aria-hidden="true"
          className="absolute inset-0 -z-10 origin-bottom rounded-[30px] bg-surface shadow-bar max-sm:rounded-b-none"
        />
        <parts.Title className="sr-only">Ask</parts.Title>
        <parts.Panel ref={panel} className="relative">
          <div ref={current} key={view} className="origin-bottom">
          {view === "list" ? (
            <>
              <div className={fieldRow}>
                <SparkleIcon className="size-4.5 shrink-0 text-ink" />
                <parts.Input ref={searchField} autoFocus placeholder="Type a command or ask anything" className={fieldText} />
              </div>
              {/* The chosen row takes a soft grey tint across its whole width. */}
              <parts.List className="flex max-h-[min(360px,50vh)] flex-col gap-0.5 overflow-y-auto px-2">
                {commands.map(({ value, label, Icon }) => (
                  <parts.Item
                    key={value}
                    value={value}
                    label={label}
                    className="group flex cursor-default items-center gap-3 rounded-2xl px-3 py-2.5 text-[15px] font-semibold data-highlighted:bg-selected"
                  >
                    <Icon className="shrink-0 text-muted group-data-highlighted:text-ink" />
                    <span>{label}</span>
                    <span aria-hidden="true" className="invisible ml-auto text-[13px] text-muted group-data-highlighted:visible">
                      ↵
                    </span>
                  </parts.Item>
                ))}
                <parts.Item
                  value={ASK}
                  className="group flex cursor-default items-center gap-3 rounded-2xl px-3 py-2.5 text-[15px] font-semibold data-highlighted:bg-selected"
                >
                  {({ query }) => (
                    <>
                      <AskIcon className="shrink-0 text-muted group-data-highlighted:text-ink" />
                      <span className="min-w-0 truncate">Ask “{query}”</span>
                      <span aria-hidden="true" className="invisible ml-auto text-[13px] text-muted group-data-highlighted:visible">
                        ↵
                      </span>
                    </>
                  )}
                </parts.Item>
              </parts.List>
              <parts.Empty className="px-5 py-5 text-[15px] text-muted">
                {({ query }) => <>No commands match “{query}”</>}
              </parts.Empty>
            </>
          ) : view === "conversation" ? (
            <Conversation agent={agent} />
          ) : view === "notes" ? (
            <Notes
              onChoose={(reminder) => {
                onNoteChosen(reminder)
                // Only a reminder still waiting can be edited; one already sent or not is shown in its week.
                if (reminder.status !== "pending") return bar.close()
                setEditing(reminder)
                startFormSession()
                swapTo("reminder")
              }}
              onAddNote={() => {
                setEditing(null)
                startFormSession("note")
                swapTo("reminder")
              }}
            />
          ) : editing && readOnly(editing) ? (
            <>
              <div className={fieldRow}>
                <BellIcon className="size-4.5 shrink-0 text-ink" />
                <p className="text-[17px] font-semibold">Reminder</p>
              </div>
              <ReminderView key={`${formSession}-${editing.id}`} reminder={editing} onDoneChanged={doneChanged} />
            </>
          ) : (
            <>
              <div className={fieldRow}>
                <BellIcon className="size-4.5 shrink-0 text-ink" />
                <p className="text-[17px] font-semibold">{editing ? "Edit reminder" : "New reminder"}</p>
              </div>
              <ReminderForm
                key={`${formSession}-${editing?.id ?? "new"}`}
                editing={editing ?? undefined}
                firstField={firstField}
                onSaved={(reminder) => {
                  // From a session that has ended: the week shows the save, with no flight, and the bar stays as
                  // it is now.
                  if (formSession !== liveSession.current) {
                    if (editing) onReminderChanged(reminder)
                    else onReminderSaved?.(reminder, null)
                    return
                  }
                  const from = paper.current!.getBoundingClientRect()
                  if (root.current) root.current.dataset.closing = "saved"
                  if (editing) onReminderChanged(reminder)
                  else onReminderSaved?.(reminder, from)
                  bar.close()
                }}
                onDeleted={(reminder) => {
                  if (formSession !== liveSession.current) return onReminderDeleted(reminder)
                  if (root.current) root.current.dataset.closing = "saved"
                  onReminderDeleted(reminder)
                  bar.close()
                }}
                onDoneChanged={doneChanged}
              />
            </>
          )}
          </div>
          <div ref={footer} aria-hidden="true" className="px-5 pt-2 pb-3.5 text-[13px] font-medium text-muted">
            <div ref={hintRow} className="flex min-h-[22.5px] flex-wrap gap-x-5 gap-y-1.5">
              {(view === "conversation"
                ? conversationHints(agent, dashedHint)
                : view === "reminder" && editing && readOnly(editing)
                  ? viewHints(editing)
                  : hints[view]
              ).map(([keys, action]) => (
                <span key={action} className="inline-flex items-center gap-1.5">
                  {keys.map((key) => (
                    <kbd key={key} className={keycap}>
                      {key}
                    </kbd>
                  ))}
                  {action}
                </span>
              ))}
            </div>
          </div>
        </parts.Panel>
      </parts.Content>
    </parts.Root>
  )
}

const CommandBarShortcut = parts.Shortcut
const CommandBarTrigger = parts.Trigger

export { CommandBar, CommandBarShortcut, CommandBarTrigger, keycap, type CommandBarHandle }
