import { APICallError } from "ai"
import { describe, expect, test } from "vitest"
import { callBudget, waitingForGroq } from "./live/budget"

// The live run's ASK_LIVE_CALLS counts every request to Groq, retries after a 429 included, and refuses one past it
// before it's sent. Here Groq is a fake that answers 429 a given number of times.

const tooBusy = () =>
  new APICallError({ message: "Rate limit reached", url: "https://groq.example/chat", requestBodyValues: {}, statusCode: 429, responseHeaders: { "retry-after": "0" } })

// A fake Groq: 429 for the first `busy` requests, then an answer. It counts every request it receives.
function fakeGroq(busy: number) {
  const groq = { received: 0 }
  const call = async () => {
    groq.received++
    if (groq.received <= busy) throw tooBusy()
    return "answer"
  }
  return { groq, call }
}

const noWait = async () => undefined

describe("waitingForGroq", () => {
  test("each retry after a 429 takes a call from the budget", async () => {
    const budget = callBudget(5)
    const { groq, call } = fakeGroq(2)

    expect(await waitingForGroq(call, { budget, waits: 3, sleep: noWait })).toBe("answer")

    expect(groq.received).toBe(3)
    expect(budget.used).toBe(3)
  })

  test("a retry past the agreed calls is refused before it reaches Groq", async () => {
    const budget = callBudget(2)
    const { groq, call } = fakeGroq(5)

    await expect(waitingForGroq(call, { budget, waits: 3, sleep: noWait })).rejects.toThrow("The 2 Groq calls agreed for this run are used up")

    expect(groq.received).toBe(2)
  })

  test("calls already used by earlier sentences count too", async () => {
    const budget = callBudget(3)
    await waitingForGroq(fakeGroq(1).call, { budget, waits: 3, sleep: noWait })
    const { groq, call } = fakeGroq(0)

    expect(await waitingForGroq(call, { budget, waits: 3, sleep: noWait })).toBe("answer")
    await expect(waitingForGroq(call, { budget, waits: 3, sleep: noWait })).rejects.toThrow("used up")
    expect(groq.received).toBe(1)
  })

  test("ASK_LIVE_CALLS=0 sends nothing at all", async () => {
    const { groq, call } = fakeGroq(0)

    await expect(waitingForGroq(call, { budget: callBudget(0), waits: 3, sleep: noWait })).rejects.toThrow("used up")
    expect(groq.received).toBe(0)
  })

  test("Groq's wait is waited out, and an error that isn't a 429 isn't retried", async () => {
    const waited: number[] = []
    const budget = callBudget(5)
    await waitingForGroq(fakeGroq(1).call, { budget, waits: 3, sleep: noWait, onWait: (ms) => waited.push(ms) })
    expect(waited).toEqual([250])

    const broken = { received: 0 }
    const call = async () => {
      broken.received++
      throw new Error("Bad request")
    }
    await expect(waitingForGroq(call, { budget, waits: 3, sleep: noWait })).rejects.toThrow("Bad request")
    expect(broken.received).toBe(1)
  })
})
