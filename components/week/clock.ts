"use client"

import { useEffect, useState } from "react"

// The page's one clock: the browser's time when it's known (`start`), then the time again at every new minute.
// Today's column and the now line both read it, so they move to a new day together.
function useMinuteClock(start: Date | null) {
  const [tick, setTick] = useState<Date | null>(null)
  const running = start !== null
  useEffect(() => {
    if (!running) return
    let timer = 0
    const next = () => {
      timer = window.setTimeout(() => {
        setTick(new Date())
        next()
      }, 60_000 - (Date.now() % 60_000))
    }
    next()
    return () => window.clearTimeout(timer)
  }, [running])
  return tick ?? start
}

export { useMinuteClock }
