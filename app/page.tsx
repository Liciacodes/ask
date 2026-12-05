"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { Account } from "@/components/account";
import { RemindersToggle } from "@/components/reminders-toggle";
import { SiteFooter } from "@/components/site-footer";
import { CommandBar, CommandBarShortcut, CommandBarTrigger, keycap, type CommandBarHandle } from "@/components/command-bar/command-bar";
import { ChevronLeftIcon, ChevronRightIcon, SparkleIcon } from "@/components/command-bar/icons";
import type { Done, Proposal } from "@/components/command-bar/use-agent";
import { cardRects, playArrival, playFadeIn } from "@/components/week/arrival";
import { useMinuteClock } from "@/components/week/clock";
import { localWhen, shiftWeek, weekDays, weekStartOf, whenOf, type Day } from "@/components/week/days";
import { useWeek } from "@/components/week/use-week";
import { Week, WeekNote, type Dashed } from "@/components/week/week";
import type { ReminderJson } from "@/lib/reminders";
import { localDateTime } from "@/lib/time";

type Outcome =
  | { saved: ReminderJson }
  | { agent: Done }
  | { moved: ReminderJson }
  | { notMoved: { title: string; reason: string } }
  | { deleted: ReminderJson }
  | { doneChanged: ReminderJson }
  | null;

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// The reminder's title stands out from the rest of the line.
const marked = "font-semibold";

// Previous and next week: quiet icon buttons beside the "Week of" line, 44px to tap.
const weekArrow =
  "grid size-11 place-items-center rounded-xl text-ink outline-offset-2 hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent";
// "This week", away from it: a white pill like the header's others.
const thisWeekButton =
  "ml-1 flex min-h-11 items-center rounded-2xl bg-surface px-3.5 text-[14px] font-semibold text-ink shadow-button outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent";

// The calendar tile in the header: today's month on red, and today's date under it, whichever week is shown.
function TodayTile({ now, timezone }: { now: Date; timezone: string }) {
  const month = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: timezone }).format(now);
  const day = new Intl.DateTimeFormat(undefined, { day: "numeric", timeZone: timezone }).format(now);
  return (
    <span aria-hidden="true" className="flex w-13 shrink-0 flex-col items-center overflow-hidden rounded-[14px] bg-surface shadow-tile">
      <span className="w-full bg-month py-0.75 text-center text-[11px] font-bold tracking-[0.06em] text-on-month uppercase">{month}</span>
      <span className="pt-0.75 pb-1.25 text-[22px] leading-tight font-bold tabular-nums">{day}</span>
    </span>
  );
}

function AgentOutcome({ done, reminder }: Done) {
  const title = <span className={marked}>{reminder.title}</span>;
  if (done === "create") return <>Saved {title} for {whenOf(reminder)}</>;
  if (done === "change") return <>Changed {title}, now {whenOf(reminder)}</>;
  if (done === "cancel") return <>Cancelled {title}</>;
  return <>Brought back {title} for {whenOf(reminder)}</>;
}

// Where the week shows a card the bar is waiting on: a new reminder or a change, on a day of this week. Cancel and
// restore show nothing.
function dashedFor(proposal: Proposal | null, days: Day[] | undefined): Dashed | null {
  if (!proposal || !days) return null;
  const { preview } = proposal;
  if (preview.action !== "create" && preview.action !== "change") return null;
  const card = preview.action === "create" ? preview.reminder : preview.after;
  if (!days.some((day) => day.key === card.date)) return null;
  return { id: proposal.id, title: card.title, category: card.category, day: card.date, time: card.time, replaces: proposal.replaces };
}

// The hint line under the bar's card says where the dashed card is.
function dashedHint(dashed: Dashed | null, days: Day[] | undefined) {
  if (!dashed) return undefined;
  if (days?.find((day) => day.key === dashed.day)?.today) return "the dashed card today shows where it will go";
  return `the dashed card on ${localWhen({ date: dashed.day, time: dashed.time }).weekday} shows where it will go`;
}

// The server can't know the reader's timezone or today's date there, so the week renders once the browser can say.
// It also reads, once, whether the page was opened after Delete account (components/account.tsx), and tidies the
// address so a reload doesn't say it again.
let browser: { timezone: string; now: Date; accountDeleted: boolean } | undefined;
function accountJustDeleted() {
  const url = new URL(window.location.href);
  if (url.searchParams.get("account") !== "deleted") return false;
  url.searchParams.delete("account");
  window.history.replaceState(window.history.state, "", url);
  return true;
}
const readBrowser = () =>
  (browser ??= { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, now: new Date(), accountDeleted: accountJustDeleted() });
const nothingOnServer = () => null;
const neverChanges = () => () => {};

export default function Home() {
  const [outcome, setOutcome] = useState<Outcome>(null);
  const here = useSyncExternalStore(neverChanges, readBrowser, nothingOnServer);
  const timezone = here?.timezone ?? null;
  // One clock for the whole week: today's column and the now line move to a new day together, and a new week loads
  // its reminders.
  const now = useMinuteClock(here?.now ?? null);
  // The week shown: its Monday, or null for this week, which moves on with the clock.
  const [shownWeek, setShownWeek] = useState<string | null>(null);
  const [barOpen, setBarOpen] = useState(false);
  const week = here && now ? weekDays(now, here.timezone, shownWeek) : null;
  const currentWeek = now && timezone ? weekStartOf(now, timezone) : null;
  const { state, retry, put, move, saving } = useWeek(timezone, week?.start ?? null);
  const [newest, setNewest] = useState<string | null>(null);
  const weekList = useRef<HTMLOListElement>(null);
  const commandBar = useRef<CommandBarHandle>(null);
  const arriving = useRef<{ id: string; from: DOMRect; before: ReturnType<typeof cardRects> } | null>(null);
  const fading = useRef<string | null>(null);
  const stopArrival = useRef<(() => void) | null>(null);
  // Each change of week slides the days in from the side it came from; `key` restarts the slide.
  const [slide, setSlide] = useState<{ key: number; from: "left" | "right" } | null>(null);
  const sliding = useRef<Animation | null>(null);
  const scrollToNow = useRef(false);

  const goToWeek = (start: string) => {
    if (!week || !currentWeek || start === week.start) return;
    setSlide((was) => ({ key: (was?.key ?? 0) + 1, from: start > week.start ? "right" : "left" }));
    setShownWeek(start === currentWeek ? null : start);
  };
  const goToWeekOf = (reminder: ReminderJson) => {
    if (timezone) goToWeek(weekStartOf(new Date(reminder.due_at), timezone));
  };
  const showThisWeek = () => {
    if (currentWeek) goToWeek(currentWeek);
    scrollToNow.current = true;
  };
  const step = (weeks: number) => {
    if (week) goToWeek(shiftWeek(week.start, weeks));
  };

  // [ and ] move a week back or on, unless the bar is open or the person is typing.
  const stepRef = useRef(step);
  useLayoutEffect(() => {
    stepRef.current = step;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (barOpen || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "[" && event.key !== "]") return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      stepRef.current(event.key === "]" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The days slide 32px in from the side the new week comes from, over 200ms. A new change of week stops the last
  // slide where it is, so the days always come to rest on the week the header names. No slide with reduced motion.
  useLayoutEffect(() => {
    const days = weekList.current;
    if (!slide || !days) return;
    sliding.current?.cancel();
    sliding.current = null;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const offset = slide.from === "right" ? 32 : -32;
    sliding.current = days.animate([{ transform: `translateX(${offset}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], {
      duration: 200,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
  }, [slide]);

  // Show this week scrolls the now line into view, once this week is on screen.
  useEffect(() => {
    if (!scrollToNow.current || !week?.current) return;
    scrollToNow.current = false;
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    const target = document.querySelector("[data-now]") ?? weekList.current;
    target?.scrollIntoView({ block: "center", behavior });
  });

  // The card the bar is waiting on, kept while its id stays the same: the bar reports a new object every render.
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const propose = useCallback((next: Proposal | null) => setProposal((was) => (was?.id === next?.id ? was : next)), []);
  // The reminder a yes has just saved in a dashed card's place, while that card fills to solid.
  const [landing, setLanding] = useState<string | null>(null);
  const landed = useCallback(() => setLanding(null), []);
  const dashed = dashedFor(proposal, week?.days);

  // Once the new card is in the week, fly it in (or, from a conversation with no dashed card, fade it in) before the
  // browser paints it.
  // A card saved into another week waits for that week to load before it fades in.
  useLayoutEffect(() => {
    const arrival = arriving.current;
    const fade = fading.current;
    if (!weekList.current || state.status !== "ready") return;
    if (arrival) {
      arriving.current = null;
      stopArrival.current = playArrival({ week: weekList.current, ...arrival });
    } else if (fade) {
      fading.current = null;
      stopArrival.current?.();
      stopArrival.current = playFadeIn({ week: weekList.current, id: fade });
    }
  }, [state]);

  const inThisWeek = (reminder: ReminderJson) =>
    week !== null && reminder.due_at >= week.from.toISOString() && reminder.due_at < week.to.toISOString();

  // A notification's Snooze or Done (public/sw.js) changed a reminder: its card shows it at once, at its new time or
  // done, or leaves the week it's no longer in.
  const fromNotification = useEffectEvent((event: MessageEvent) => {
    const message = event.data as { type?: string; reminder?: ReminderJson } | null;
    if (message?.type !== "reminder-changed" || !message.reminder) return;
    put(message.reminder, inThisWeek(message.reminder));
  });
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const listen = (event: MessageEvent) => fromNotification(event);
    navigator.serviceWorker.addEventListener("message", listen);
    return () => navigator.serviceWorker.removeEventListener("message", listen);
  }, []);

  const shortcut = <CommandBarShortcut className={`${keycap} min-w-11 text-[12px]`} />;

  return (
    <main className="mx-auto flex w-full max-w-[1272px] flex-1 flex-col px-4 py-7">
      <CommandBar
        onChoose={(chosen) => {
          if (chosen.value === "show-this-week") showThisWeek();
        }}
        onNoteChosen={(reminder) => {
          // Its week, with its card ringed; the bar opens it to edit, when it can be edited.
          goToWeekOf(reminder);
          setNewest(reminder.id);
        }}
        onReminderSaved={(saved, from) => {
          const flies = inThisWeek(saved);
          if (flies && weekList.current) {
            stopArrival.current?.();
            // From the bar's card, or, for a save that finished after its form closed, a fade in place.
            if (from) arriving.current = { id: saved.id, from, before: cardRects(weekList.current) };
            else fading.current = saved.id;
          }
          // The save answer arrives outside any key or click, so React would render it a frame or more later.
          // Render now, so the card flies in the same moment the bar starts to fade.
          flushSync(() => {
            setOutcome({ saved });
            setNewest(saved.id);
            if (flies) put(saved, true);
            else {
              // Saved into another week: show that week, where the card fades in once it loads.
              fading.current = saved.id;
              goToWeekOf(saved);
            }
          });
        }}
        onAgentDone={(result) => {
          // A cancelled reminder leaves the week; anything else shows on its day, going to its week if need be.
          const kept = result.reminder.status !== "cancelled";
          const shows = kept && inThisWeek(result.reminder);
          setOutcome({ agent: result });
          put(result.reminder, shows);
          if (!kept) return;
          setNewest(result.reminder.id);
          if (!shows) {
            fading.current = result.reminder.id;
            goToWeekOf(result.reminder);
            return;
          }
          // The dashed card becomes the saved one in its place; without one, the card fades in.
          const at = timezone ? localDateTime(new Date(result.reminder.due_at), timezone) : null;
          if (dashed && at?.date === dashed.day && at.time === dashed.time) setLanding(result.reminder.id);
          else fading.current = result.reminder.id;
        }}
        onReminderChanged={(reminder) => {
          // Saved from the form after a click on its card: it changes in place, or moves to its new day, in this
          // week or another, which then shows.
          const shows = inThisWeek(reminder);
          setOutcome({ agent: { done: "change", reminder } });
          put(reminder, shows);
          setNewest(reminder.id);
          if (!shows) {
            fading.current = reminder.id;
            goToWeekOf(reminder);
          }
        }}
        onReminderDeleted={(reminder) => {
          setOutcome({ deleted: reminder });
          put(reminder, false);
        }}
        onReminderDone={(reminder) => {
          setOutcome({ doneChanged: reminder });
          put(reminder, inThisWeek(reminder));
        }}
        ref={commandBar}
        onProposal={propose}
        onOpenChange={setBarOpen}
        dashedHint={dashedHint(dashed, week?.days)}
        className="flex flex-1 flex-col"
      >
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-h-14 items-center gap-4">
            {here && now && <TodayTile now={now} timezone={here.timezone} />}
            {week && (
              <div className="flex flex-col">
                <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.015em]">{week.title}</h1>
                <div className="-ml-1 flex flex-wrap items-center gap-x-1">
                  {/* Seen only: screen readers hear the week from the section's heading below. */}
                  <p aria-hidden="true" className="mr-1 ml-1 text-[14px] font-medium text-muted">
                    Week of {week.range}
                  </p>
                  <button type="button" aria-label="Previous week" aria-keyshortcuts="[" title="Previous week ( [ )" onClick={() => step(-1)} className={weekArrow}>
                    <ChevronLeftIcon className="size-4" />
                  </button>
                  <button type="button" aria-label="Next week" aria-keyshortcuts="]" title="Next week ( ] )" onClick={() => step(1)} className={weekArrow}>
                    <ChevronRightIcon className="size-4" />
                  </button>
                  {!week.current && (
                    <button type="button" onClick={showThisWeek} className={thisWeekButton}>
                      This week
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {/* A touch screen has no shortcut to show, so the button keeps even sides. */}
            <CommandBarTrigger className="flex min-h-11.5 items-center gap-2.5 rounded-2xl bg-strong py-1 pr-2 pl-4.5 touch:pr-4.5 text-[15px] font-semibold text-on-strong outline-offset-2 transition-transform duration-160 ease-out focus-visible:outline-2 focus-visible:outline-accent active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100">
              <SparkleIcon className="size-4" />
              Ask anything
              <CommandBarShortcut className="min-w-11 rounded-[10px] bg-strong-key px-2.25 py-1.25 text-center font-sans text-[12px] font-semibold touch:hidden" />
            </CommandBarTrigger>
            <RemindersToggle />
            <Account />
          </div>
        </header>
        <section aria-labelledby="week-title" className="mt-5 flex flex-1 flex-col">
          {/* The header shows which week it is; this names it for screen readers. */}
          <h2 id="week-title" className="sr-only">
            {week && !week.current ? `Week of ${week.range}` : `This week${week ? `, ${week.range}` : ""}`}
          </h2>
          <div data-week-line="" className="flex min-h-6 flex-wrap items-center gap-x-5 gap-y-1 text-[14px]">
            <p role="status" className="empty:-me-5">
              {/* Until anything else happens. */}
              {!outcome && here?.accountDeleted && "Your account was deleted."}
              {outcome && "saved" in outcome && (
                <>
                  Saved <span className={marked}>{outcome.saved.title}</span> for {whenOf(outcome.saved)}
                </>
              )}
              {outcome && "agent" in outcome && <AgentOutcome {...outcome.agent} />}
              {outcome && "moved" in outcome && (
                <>
                  Moved <span className={marked}>{outcome.moved.title}</span> to {whenOf(outcome.moved)}
                </>
              )}
              {outcome && "deleted" in outcome && (
                <>
                  Deleted: <span className={marked}>{outcome.deleted.title}</span>
                </>
              )}
              {outcome && "doneChanged" in outcome && (
                <>
                  {outcome.doneChanged.done_at ? "Done" : "Not done"}: <span className={marked}>{outcome.doneChanged.title}</span>
                </>
              )}
              {outcome && "notMoved" in outcome && (
                <>
                  Couldn&apos;t move <span className={marked}>{outcome.notMoved.title}</span>: {sentence(outcome.notMoved.reason)}
                </>
              )}
            </p>
            {week && (
              <WeekNote
                state={state}
                onRetry={retry}
                emptyHint={
                  week.current ? (
                    <>
                      Nothing due this week. <span className="touch:hidden">Press {shortcut} to create a reminder.</span>
                      <span className="hidden touch:inline">Tap Ask anything to create a reminder.</span>
                    </>
                  ) : (
                    <>Nothing due in the week of {week.range}.</>
                  )
                }
              />
            )}
          </div>
          {week && timezone && (
            <Week
              ref={weekList}
              days={week.days}
              now={now!}
              timezone={timezone}
              state={state}
              newest={newest}
              saving={saving}
              dashed={dashed}
              landing={landing}
              onLanded={landed}
              barOpen={barOpen}
              onOpen={(reminder) => commandBar.current?.edit(reminder)}
              onMove={async (reminder, day) => {
                const result = await move(reminder, day);
                setOutcome(result.ok ? { moved: result.reminder } : { notMoved: { title: reminder.title, reason: result.reason } });
              }}
            />
          )}
        </section>
      </CommandBar>
      <SiteFooter className="mt-6" />
    </main>
  );
}
