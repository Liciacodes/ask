import { BellIcon, CalendarIcon, NoteAddIcon, NotesIcon } from "./icons"

// The bar's menu. Create reminder and Add note open the form (Add note with its Note field first), Show this week
// goes back to the current week, and Show notes lists the reminders that have one.
const commands = [
  { value: "create-reminder", label: "Create reminder", Icon: BellIcon },
  { value: "add-note", label: "Add note", Icon: NoteAddIcon },
  { value: "show-this-week", label: "Show this week", Icon: CalendarIcon },
  { value: "show-notes", label: "Show notes", Icon: NotesIcon },
] as const

type Command = (typeof commands)[number]

export { commands, type Command }
