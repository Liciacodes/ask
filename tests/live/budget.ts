import { APICallError } from "ai"

// The live run's limit on Groq calls (ASK_LIVE_CALLS), counted per request that leaves for Groq: a 429 retry is a
// request too, so it takes a call like any other, before it's sent. Kept apart from agent.live.ts so a normal test
// (tests/live-budget.test.ts) can check it with a fake Groq.

type CallBudget = { take: () => void; readonly used: number }

// `agreed` calls, Infinity when no number was named. Taking one past it throws before the request is sent.
function callBudget(agreed: number): CallBudget {
  let used = 0
  return {
    take() {
      if (used >= agreed) throw new Error(`The ${agreed} Groq calls agreed for this run are used up`)
      used++
    },
    get used() {
      return used
    },
  }
}

type Waiting = { budget: CallBudget; waits: number; sleep: (ms: number) => Promise<unknown>; onWait?: (ms: number) => void }

// Sends `call` to Groq, and when Groq answers 429, waits as long as it says and sends it again, up to `waits` times.
// Every attempt, the first and each retry, takes a call from the budget first.
async function waitingForGroq<T>(call: () => PromiseLike<T>, { budget, waits, sleep, onWait }: Waiting): Promise<T> {
  for (let waited = 0; ; waited++) {
    budget.take()
    try {
      return await call()
    } catch (error) {
      if (waited === waits || !APICallError.isInstance(error) || error.statusCode !== 429) throw error
      const seconds = Number(error.responseHeaders?.["retry-after"])
      const ms = (Number.isFinite(seconds) ? seconds * 1000 : 10_000) + 250
      onWait?.(ms)
      await sleep(ms)
    }
  }
}

export { callBudget, waitingForGroq, type CallBudget }
