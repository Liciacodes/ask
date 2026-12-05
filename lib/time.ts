import { TZDate } from "@date-fns/tz"

function canonicalTimeZone(name: string): string | null {
  if (/^[+-]/.test(name)) return null
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

function weekRange(now: Date, timeZone: string) {
  const today = new TZDate(now.getTime(), timeZone)
  const daysSinceMonday = (today.getDay() + 6) % 7
  const monday = new TZDate(today.getFullYear(), today.getMonth(), today.getDate() - daysSinceMonday, timeZone)
  const nextMonday = new TZDate(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7, timeZone)
  return { from: new Date(monday.getTime()), to: new Date(nextMonday.getTime()) }
}

const pad = (n: number) => String(n).padStart(2, "0")

// "2026-11-20" and "18:00" on the clock in `timeZone`, as an exact moment. The model works in local dates and
// times; the server does the timezone maths, which models are prone to get wrong by an hour.
function instantAt(date: string, time: string, timeZone: string) {
  const [year, month, day] = date.split("-").map(Number)
  const [hours, minutes] = time.split(":").map(Number)
  return new Date(new TZDate(year, month - 1, day, hours, minutes, timeZone).getTime())
}

// An exact moment as the date and 24-hour time on the clock in `timeZone`.
function localDateTime(instant: Date, timeZone: string) {
  const local = new TZDate(instant.getTime(), timeZone)
  return {
    date: `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`,
    time: `${pad(local.getHours())}:${pad(local.getMinutes())}`,
  }
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

// `count` calendar days from a local date, each with its weekday: "2026-11-18" gives Wed 2026-11-18, Thu 2026-11-19…
// Whole days only, so it needs no timezone and no clock change can shift it.
function daysFrom(today: string, count: number) {
  const [year, month, day] = today.split("-").map(Number)
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.UTC(year, month - 1, day + i))
    return { weekday: WEEKDAYS[date.getUTCDay()], date: date.toISOString().slice(0, 10) }
  })
}

// From the start of local day `from` up to, not including, the start of the day after local day `to`.
function localDays(from: string, to: string, timeZone: string) {
  const [year, month, day] = to.split("-").map(Number)
  return { start: instantAt(from, "00:00", timeZone), end: new Date(new TZDate(year, month - 1, day + 1, timeZone).getTime()) }
}

// An exact moment as ISO 8601 on the clock in `timeZone`, with that zone's offset then: "2026-12-08T09:00:00+01:00".
function isoInZone(instant: Date, timeZone: string) {
  const local = new TZDate(instant.getTime(), timeZone)
  const { date, time } = localDateTime(instant, timeZone)
  const offset = -local.getTimezoneOffset()
  const sign = offset < 0 ? "-" : "+"
  return `${date}T${time}:${pad(local.getSeconds())}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}

export { canonicalTimeZone, daysFrom, instantAt, isoInZone, localDateTime, localDays, weekRange }
