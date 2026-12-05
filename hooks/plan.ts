import type { Activity, AnswersView, PartTrack, Schedule, SchedulePart, ScheduleStatus } from '../types'
import { SINCE_SLACK_MS, followsAgents } from './track'

const MIN = 60_000

export const STATUSES: readonly ScheduleStatus[] = ['pending', 'running', 'done', 'failed', 'blocked']

/**
 * Why no start or end can be said for a part: it is the person's own step, it is blocked on
 * something else, it is marked running with nothing in this session at work on it (stalled), it is
 * marked running while the lead's turn is stopped on an open question (paused), it is a background
 * job left up long after the turn ended (up), it has no estimate, nothing ahead of it is running
 * (not started), or it comes after such a part.
 */
export type Open = 'person' | 'blocked' | 'stalled' | 'paused' | 'up' | 'unknown' | 'unstarted' | 'behind'

/**
 * When a part is expected to start and end, as a low and a high estimate (ms since the epoch).
 * `isTimed` is true only for work that is really under way with an estimate, work that is
 * finished, and pending work behind such work: only then may a clock time be shown for it.
 * Otherwise `open` says why not, and the times are only the earliest they could be.
 */
export type Window = { startLo: number; startHi: number; endLo: number; endHi: number; isTimed?: boolean; open?: Open; behind?: string }

/**
 * How much longer a part that has run past its estimate goes on, as shares of the time it has run
 * past the estimate's low end. Measured on 806 real workflow agents: 29% ran past the high end of
 * their estimate, and what they then still had left was mostly between these shares (the old rule,
 * "one minute from now" for as long as it runs, was wrong by more than 5 minutes 3 to 5 times in 10).
 */
export const OVERRUN = { lo: 0.15, hi: 0.75 } as const

const isFinished = (part: SchedulePart) => part.status === 'done' || part.status === 'failed'

/**
 * True for a part marked running by hand that nothing follows, while nothing in this session is
 * at work (`isIdle`: the lead's turn has ended and no agent, workflow run or background job is
 * running). Its clock would count down with nobody working, so no time is shown for it.
 */
export const isStalled = (part: SchedulePart, isIdle: boolean) => isIdle && part.status === 'running' && !part.auto && !followsAgents(part.track)

/** True when nothing in this session is at work: the lead's turn has ended or is stopped on the person, and no agent, run or job is running. */
export const isIdleNow = (at: Activity | undefined) => at !== undefined && (at.leadTurn === 'ended' || at.leadTurn === 'waiting') && at.agents === 0 && at.runs === 0 && at.jobs === 0

/** True when agents, workflow runs or background jobs are at work, whatever the lead's own turn is doing. */
export const isOthersAtWork = (at: Activity | undefined) => at !== undefined && at.agents + at.runs + at.jobs > 0

/** True for a background job's part that is still up long after the lead's turn ended (see lead.ts): not work toward the finish. */
export const isLeftUp = (part: SchedulePart) => part.status === 'running' && part.isLeftUp === true

/**
 * What `project` needs to know of the session: `isIdle` (see isIdleNow), and `pausedAt` when the
 * idleness is the lead's turn stopped on an open question, asked then. A part marked running by
 * hand is then paused, not forgotten: what was left of it when the question was asked is still left.
 */
export type Idle = boolean | { isIdle: boolean; pausedAt?: number }

/**
 * Projects every part: finished parts keep their real times, a running part ends its estimate
 * after it started, and a pending part starts when the parts it waits for end (or now) and takes
 * its estimate. A running part past its estimate is not about to end: it is given a share of its
 * overrun still to go (OVERRUN), never less than a minute. The lead's own part restates its time
 * left on every tick, so it is taken at its word.
 *
 * Time that is not work in progress is never counted as a finish time: a part that waits on the
 * person counts nothing of its own (the lead's own part counts the working time it has left once
 * they answer), a running part with no estimate or with nothing at work on it counts nothing, and
 * each of these, and everything after them, is marked not timed (see Window).
 */
export function project(parts: readonly SchedulePart[], now: number, idle: Idle = false): Map<string, Window> {
  const isIdle = typeof idle === 'boolean' ? idle : idle.isIdle
  const pausedAt = typeof idle === 'boolean' ? undefined : idle.pausedAt
  const byId = new Map(parts.map(part => [part.id, part]))
  const out = new Map<string, Window>()
  const visiting = new Set<string>()

  const visit = (part: SchedulePart): Window => {
    const known = out.get(part.id)
    if (known) return known
    if (visiting.has(part.id)) return { startLo: now, startHi: now, endLo: now, endHi: now, isTimed: false, open: 'behind' }
    visiting.add(part.id)
    let w: Window
    if (isFinished(part)) {
      const end = part.finishedAt ?? now
      const start = part.startedAt ?? end
      w = { startLo: start, startHi: start, endLo: end, endHi: end, isTimed: true }
    } else if (part.status === 'running') {
      const start = part.startedAt ?? now
      const elapsed = now - start
      // A job left up in the background is not work toward the finish: no time is counted for it.
      if (isLeftUp(part)) w = { startLo: start, startHi: start, endLo: now, endHi: now, isTimed: false, open: 'up' }
      else if (isStalled(part, isIdle) && pausedAt !== undefined) {
        // Paused on an open question: no end can be said, but what was left when the question was asked is still left.
        const at = Math.max(start, Math.min(now, pausedAt))
        const ran = at - start
        const over = Math.max(0, ran - part.estimateMin * MIN)
        const left = (max: number, share: number) => (part.noEstimate ? 0 : Math.max(max * MIN, ran + MIN, ran + share * over) - ran)
        w = { startLo: start, startHi: start, endLo: now + left(part.estimateMin, OVERRUN.lo), endHi: now + left(part.estimateMax, OVERRUN.hi), isTimed: false, open: 'paused' }
      }
      // Nothing at work on it comes before "no estimate": a part nobody works on is not "working".
      else if (isStalled(part, isIdle)) w = { startLo: start, startHi: start, endLo: now, endHi: now, isTimed: false, open: 'stalled' }
      else if (isUnknown(part)) w = { startLo: start, startHi: start, endLo: now, endHi: now, isTimed: false, open: 'unknown' }
      else {
        const past = part.eta?.leftMid !== undefined ? 0 : Math.max(0, elapsed - part.estimateMin * MIN)
        w = {
          startLo: start,
          startHi: start,
          endLo: start + Math.max(part.estimateMin * MIN, elapsed + MIN, elapsed + OVERRUN.lo * past),
          endHi: start + Math.max(part.estimateMax * MIN, elapsed + MIN, elapsed + OVERRUN.hi * past),
          isTimed: true,
        }
      }
    } else {
      let lo = now
      let hi = now
      let ahead = 0
      let behind: string | undefined
      for (const id of part.after) {
        const dep = byId.get(id)
        if (!dep) continue
        const d = visit(dep)
        lo = Math.max(lo, d.endLo)
        hi = Math.max(hi, d.endHi)
        if (!isFinished(dep)) {
          ahead += 1
          if (!d.isTimed && behind === undefined) behind = dep.id
        }
      }
      if (part.status === 'blocked') {
        // The person's own step counts no time of its own. The lead waiting on the person began when
        // its list was set, and has what is left of its working time to go once they answer.
        const held = isWaiting(part)
        const begun = held ? part.startedAt ?? part.blockedAt : undefined
        // Any other blocked part counts nothing either: an estimate on it may be a guess at how long the block lasts, which is not work.
        const own = held && part.auto === true
        const leftLo = own ? part.eta?.leftMin ?? part.estimateMin : 0
        const leftHi = own ? part.eta?.leftMax ?? part.estimateMax : 0
        w = { startLo: begun ?? lo, startHi: begun ?? hi, endLo: lo + leftLo * MIN, endHi: hi + leftHi * MIN, isTimed: false, open: held ? 'person' : 'blocked' }
      } else {
        w = { startLo: lo, startHi: hi, endLo: lo + part.estimateMin * MIN, endHi: hi + part.estimateMax * MIN, isTimed: ahead > 0 && behind === undefined && !part.noEstimate }
        if (behind !== undefined) {
          w.open = 'behind'
          w.behind = behind
        } else if (part.noEstimate) w.open = 'unknown'
        else if (ahead === 0) w.open = 'unstarted'
      }
    }
    visiting.delete(part.id)
    out.set(part.id, w)
    return w
  }

  for (const part of parts) visit(part)
  return out
}

/**
 * Where the whole schedule stands, which decides what the heading may say:
 *   done     every part is finished;
 *   person   some unfinished part waits on the person, or the lead's turn is stopped on a question
 *            tool that is open: no finish time, "Waiting on you";
 *   blocked  some unfinished part is blocked on something else: no finish time;
 *   idle     nothing is running (parts not started, or marked running with nothing at work);
 *   running  work is under way and nothing is held: only now is a finish time shown.
 */
export type Standing = {
  kind: 'done' | 'person' | 'blocked' | 'idle' | 'running'
  /** When the first part started, and (kind done) when the last one finished. */
  start: number
  doneAt: number
  /** The estimated finish. Set only for kind running, and only when some timed work is left. */
  endLo?: number
  endHi?: number
  /** True when that finish is only the earliest it can be: some part has no time that can be said. */
  isOrLater: boolean
  /** Work left from now that is not the person's own time, in ms: low, expected and high. */
  leftLo: number
  leftMid: number
  leftHi: number
  /** The unfinished parts that hold the finish: those waiting on the person (kind person), else those blocked. */
  held: SchedulePart[]
  /** Unfinished parts by what can be said of them (see Open); `running` leaves the stalled, the paused and the left-up ones out. */
  running: SchedulePart[]
  stalled: SchedulePart[]
  /** Marked running by hand while the lead's turn is stopped on an open question. */
  paused: SchedulePart[]
  /** Background jobs still up long after the turn ended (likely servers): not work toward the finish. */
  up: SchedulePart[]
  /** Plain blocked parts with an estimate of their own, which is in no total (it may be a guess at the block). */
  uncounted: SchedulePart[]
  unknown: SchedulePart[]
  unstarted: SchedulePart[]
  pending: SchedulePart[]
  /** How many of the parts that count time rest on Claude's guess, and how many on measured times. */
  guessed: number
  measured: number
  /** True while the lead's own turn is under way (so something is at work even with no part running). */
  isLeadAtWork: boolean
  /** True while agents, workflow runs or background jobs are at work (so "nothing is running" would be false, whatever the parts say). */
  isOthersAtWork: boolean
  windows: Map<string, Window>
}

/** A waiting part taken at its one expected time, for the middle figure of the work left. */
const expected = (p: SchedulePart): SchedulePart => {
  if (isWaiting(p) && p.eta?.leftMid !== undefined) return { ...p, estimateMin: p.eta.leftMid, estimateMax: p.eta.leftMid, eta: { ...p.eta, leftMin: p.eta.leftMid, leftMax: p.eta.leftMid } }
  return p
}

/** The schedule's standing at `now` (see Standing), given what is at work in the session; undefined with no parts. */
export function standing(schedule: Schedule, now: number, at?: Activity): Standing | undefined {
  const parts = schedule.parts
  if (parts.length === 0) return undefined
  const isIdle = isIdleNow(at)
  // Idle because a question is open (the turn has not ended): work marked running is paused from when it was asked.
  const idle: Idle = { isIdle, ...(isIdle && at?.leadTurn === 'waiting' ? { pausedAt: at.waitFrom ?? now } : {}) }
  const windows = project(parts, now, idle)
  const open = parts.filter(p => !isFinished(p))
  let start = Infinity
  let doneAt = 0
  for (const w of windows.values()) {
    start = Math.min(start, w.startLo)
    doneAt = Math.max(doneAt, w.endHi)
  }
  const endOf = (ws: Map<string, Window>, key: 'endLo' | 'endHi') => open.reduce((m, p) => Math.max(m, ws.get(p.id)?.[key] ?? now), now)
  const leftLo = endOf(windows, 'endLo') - now
  const leftHi = endOf(windows, 'endHi') - now
  const mids = project(parts.map(expected), now, idle)
  const leftMid = (endOf(mids, 'endLo') + endOf(mids, 'endHi')) / 2 - now
  const person = open.filter(isWaiting)
  const blocked = open.filter(p => p.status === 'blocked' && !isWaiting(p))
  const isOpen = (p: SchedulePart, why: Open) => windows.get(p.id)?.open === why
  const stalled = open.filter(p => isOpen(p, 'stalled'))
  const paused = open.filter(p => isOpen(p, 'paused'))
  const up = open.filter(p => isOpen(p, 'up'))
  const running = open.filter(p => p.status === 'running' && !isOpen(p, 'stalled') && !isOpen(p, 'paused') && !isOpen(p, 'up'))
  const kind: Standing['kind'] = person.length > 0 || at?.leadTurn === 'waiting' ? 'person' : open.length === 0 ? 'done' : blocked.length > 0 ? 'blocked' : running.length === 0 ? 'idle' : 'running'
  const st: Standing = {
    kind,
    start,
    doneAt,
    // A job left up in the background is not on the way to the finish, so it does not make the finish "or later".
    isOrLater: open.some(p => windows.get(p.id)?.isTimed !== true && !isOpen(p, 'up')),
    leftLo,
    leftMid,
    leftHi,
    held: person.length > 0 ? person : blocked,
    running,
    stalled,
    paused,
    up,
    uncounted: blocked.filter(p => p.estimateMax > 0 && !p.noEstimate),
    unknown: open.filter(p => windows.get(p.id)?.open === 'unknown'),
    unstarted: open.filter(p => windows.get(p.id)?.open === 'unstarted'),
    pending: open.filter(p => p.status === 'pending'),
    guessed: open.filter(p => sourceOf(p)?.kind === 'guess').length,
    measured: open.filter(p => sourceOf(p)?.kind === 'measured').length,
    isLeadAtWork: at?.leadTurn === 'working',
    isOthersAtWork: isOthersAtWork(at),
    windows,
  }
  // A finish time only while work is under way, nothing holds it, and some of what is left can be timed.
  if (kind === 'running' && leftHi >= 45_000 && open.some(p => windows.get(p.id)?.isTimed === true)) {
    st.endLo = now + leftLo
    st.endHi = now + leftHi
  }
  return st
}

/**
 * The schedule's start and finish window as callers from before `standing` read it (the
 * session-replay page is built on it); undefined with no parts. The window follows the same
 * rules as `standing`, so waits count nothing, but it cannot say why there is no finish time:
 * anything that shows a time to a person should use `standing` and `headline` instead.
 */
export function overall(schedule: Schedule, now: number) {
  const st = standing(schedule, now)
  if (!st) return undefined
  const isDone = st.kind === 'done' || schedule.parts.every(isFinished)
  return { start: st.start, endLo: isDone ? st.doneAt : now + st.leftLo, endHi: isDone ? st.doneAt : now + st.leftHi, isDone, windows: st.windows }
}

/**
 * Where a part's estimate came from, in a few words, and whether that is Claude's guess or a
 * measured time (finished agents in this run or earlier runs, earlier task lists). Undefined for a
 * part that counts no time: finished, the person's own step, or one with no estimate.
 */
export function sourceOf(part: SchedulePart): { kind: 'guess' | 'measured'; words: string } | undefined {
  if (isFinished(part) || part.noEstimate || part.eta?.isUnknown) return undefined
  if (part.eta !== undefined && (part.status !== 'blocked' || part.eta.leftMid !== undefined)) {
    const words = part.eta.note ? `${part.eta.note} · ${part.eta.basis}` : part.eta.basis
    return { kind: /^(Claude's own estimate|a first guess)/.test(part.eta.basis) ? 'guess' : 'measured', words }
  }
  if (part.status === 'blocked' || !(part.estimateMax > 0)) return undefined
  return { kind: 'guess', words: "estimate: Claude's guess" }
}

const partsWord = (n: number) => (n === 1 ? 'part' : 'parts')
const short = (text: string, max = 40) => (text.length <= max ? text : `${text.slice(0, max - 3).trimEnd()}...`)

/** Where the times in the heading came from, in one line; undefined when no part counts any time. */
export function sourcesText(st: Standing): string | undefined {
  if (st.guessed === 0 && st.measured === 0) return undefined
  if (st.measured === 0) return "Estimate only: Claude's guess, not measured."
  if (st.guessed === 0) return 'Estimate only: measured from finished work (see each part).'
  return `Estimate only: Claude's guess for ${st.guessed} ${partsWord(st.guessed)}, measured from finished work for ${st.measured}.`
}

/** The heading: one line that says where the schedule stands, and the notes under it. */
export type Headline = { text: string; tone: 'done' | 'wait' | 'idle' | 'work'; notes: string[] }

/**
 * The heading for a standing. A clock time appears only for kind running; while a part waits on
 * the person or is blocked, or nothing is running, it says so in plain words and gives at most how
 * much work is left besides, never when it will be done.
 */
export function headline(st: Standing, now: number, utcOffsetMinutes: number): Headline {
  const notes: string[] = []
  // A plain blocked part's own estimate is in no total, so what is counted is the OTHER work after it.
  const work = st.leftMid >= 45_000 ? `about ${duration(st.leftMid)} of ${st.running.length > 0 ? 'other work left' : st.uncounted.length > 0 ? 'other work after that' : 'work after that'}` : undefined
  const stalledNote = () => {
    const k = st.stalled.length
    if (k > 0) notes.push(`${k} ${k === 1 ? 'part is' : 'parts are'} marked running, but nothing in this session is working on ${k === 1 ? 'it' : 'them'}.`)
    const up = st.up.length
    if (up > 0) notes.push(`${up === 1 ? `A background job is still up (${short(st.up[0]!.name.replace(/^Background: /, ''))})` : `${up} background jobs are still up`}: likely ${up === 1 ? 'a server' : 'servers'}, not counted as work.`)
  }
  const uncountedNote = () => {
    const k = st.uncounted.length
    if (k === 1) notes.push(`Not counted: Claude's guess for ${short(st.uncounted[0]!.name)}, ${estimateText(st.uncounted[0]!)} (it may be a guess at how long the block lasts).`)
    else if (k > 1) notes.push(`Not counted: Claude's guesses for the ${k} blocked parts (they may be guesses at how long the blocks last).`)
  }
  const sources = () => {
    const from = sourcesText(st)
    if (from !== undefined) notes.push(from)
  }
  if (st.kind === 'done') return { text: `All done at ${clock(st.doneAt, utcOffsetMinutes)}`, tone: 'done', notes }
  if (st.kind === 'person' || st.kind === 'blocked') {
    const isPerson = st.kind === 'person'
    const what = isPerson ? 'Waiting on you' : `Blocked: ${st.held.length === 1 ? short(st.held[0]!.name) : `${st.held.length} parts`}`
    notes.push(isPerson ? 'No finish time while the work waits on you.' : 'No finish time until it is unblocked.')
    stalledNote()
    if (work !== undefined) uncountedNote()
    if (work !== undefined) sources()
    return { text: work !== undefined ? `${what} · ${work}` : what, tone: 'wait', notes }
  }
  if (st.kind === 'idle') {
    const n = st.pending.length
    if (n > 0) notes.push(`${n} ${partsWord(n)} not started${st.leftMid >= 45_000 ? `: about ${duration(st.leftMid)} of work` : ''}.`)
    stalledNote()
    if (n > 0 && st.leftMid >= 45_000) sources()
    return { text: st.isLeadAtWork ? 'Claude is working · no part is marked running' : st.isOthersAtWork ? 'Agents or background jobs are at work · no part is marked running' : 'Nothing is running in this session', tone: 'idle', notes }
  }
  if (st.endLo === undefined || st.endHi === undefined) {
    if (st.unknown.length > 0) notes.push(`${unknownText(st.unknown.length)}.`)
    return { text: 'Working · no finish estimate yet', tone: 'work', notes }
  }
  const when = clockRange(st.endLo, st.endHi, utcOffsetMinutes)
  if (st.isOrLater) {
    const why: string[] = []
    if (st.unknown.length > 0) why.push(unknownText(st.unknown.length))
    const n = st.unstarted.length
    if (n > 0) why.push(`${n} ${n === 1 ? 'part is' : 'parts are'} not started and nothing says when ${n === 1 ? 'it' : 'they'} will be`)
    if (why.length > 0) notes.push(`Or later: ${why.join('; ')}.`)
    stalledNote()
    sources()
    return { text: `Estimated finish ${when} or later`, tone: 'work', notes }
  }
  sources()
  return { text: `Estimated finish ${when} · in ${durationRange(st.endLo - now, st.endHi - now)}`, tone: 'work', notes }
}

/** What is running right now, in one line. */
export function nowText(st: Standing): string {
  const n = st.running.length
  if (n > 0) return `Running now: ${n} ${partsWord(n)}`
  if (st.isLeadAtWork) return "Running now: Claude's own turn, with no part marked running"
  return st.isOthersAtWork ? 'Running now: agents or background jobs, with no part marked running' : 'Nothing is running in this session'
}

/** "1h 05m", "12m", "<1m". */
export function duration(ms: number): string {
  const m = Math.round(ms / MIN)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** "1h 35m-2h 10m", or one length when both round to the same. */
export function durationRange(lo: number, hi: number): string {
  const a = duration(lo)
  const b = duration(hi)
  return a === b ? a : `${a}-${b}`
}

/** "5:05 PM" in the schedule's time zone. */
export function clock(ms: number, utcOffsetMinutes: number): string {
  const local = new Date(ms + utcOffsetMinutes * MIN)
  const h24 = local.getUTCHours()
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h}:${String(local.getUTCMinutes()).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`
}

/** "5:05-5:40 PM", or one time when the ends round to the same minute. */
export function clockRange(lo: number, hi: number, utcOffsetMinutes: number): string {
  const a = clock(lo, utcOffsetMinutes)
  const b = clock(hi, utcOffsetMinutes)
  if (a === b) return a
  const [aTime, aHalf] = a.split(' ')
  const [, bHalf] = b.split(' ')
  return aHalf === bHalf ? `${aTime}-${b}` : `${a}-${b}`
}

/** "20-30m", or "20m" when there is no range. */
export function estimateText(part: SchedulePart): string {
  const lo = Math.round(part.estimateMin)
  const hi = Math.round(part.estimateMax)
  if (lo === hi) return duration(lo * MIN)
  if (hi <= 120) return `${lo}-${hi}m`
  return `${duration(lo * MIN)}-${duration(hi * MIN)}`
}

/** The most a running part's bar shows when its estimate comes from the estimator. */
export const ESTIMATED_CAP = 0.95

/**
 * How full a part's bar is, 0 to 1. A running part never shows full until it is done. A part
 * the estimator sizes fills by time toward its expected length (the median), up to 0.95; one
 * with no basis yet has no fill at all (the pane draws a working stripe instead).
 */
export function fill(part: SchedulePart, now: number): number {
  if (part.status === 'done') return 1
  // The lead's part fills by working time (waits left out), and stays where it is while it waits on the person.
  if (part.eta?.workedFrac !== undefined && (part.status === 'running' || isWaiting(part))) return Math.min(ESTIMATED_CAP, Math.max(0, part.eta.workedFrac))
  if (isWaiting(part)) return Math.min(ESTIMATED_CAP, Math.max(0, part.progressFrac ?? 0))
  if (part.status !== 'running' || part.startedAt === undefined) return 0
  const elapsed = now - part.startedAt
  if (part.eta?.isUnknown) return 0
  if (part.eta?.midMin !== undefined) return Math.min(ESTIMATED_CAP, Math.max(0, elapsed / Math.max(part.eta.midMin * MIN, MIN)))
  const mid = ((part.estimateMin + part.estimateMax) / 2) * MIN
  const byTime = elapsed / Math.max(mid, MIN)
  // A tracked part also moves with the share of its agents that finished.
  return Math.min(0.97, Math.max(0, byTime, part.progressFrac ?? 0))
}

/** True for a part that waits on the person: the lead's own part while the work waits on them, or a step that is theirs to do. */
export const isWaiting = (part: SchedulePart) => part.status === 'blocked' && part.waitingOn !== undefined

/** Working time left as words, from the expected minutes: "under a minute left", "about 3m left", "about 1h 05m left". */
export function leftText(midMin: number): string {
  if (!(midMin * MIN >= 45_000)) return 'under a minute left'
  return `about ${duration(midMin * MIN)} left`
}

/** The count of answers as the pane and the tool's reply say it: "Answers needed from you: about 2 more · 1 so far". */
export function answersText(a: AnswersView): string {
  const about = a.source === 'lead' ? '' : 'about '
  const more = a.more === 0 ? `${a.source === 'lead' ? 'no' : 'probably no'} more` : `${about}${a.more} more`
  return `Answers needed from you: ${more} · ${a.soFar} so far`
}

/** True for a running part with nothing to estimate from yet, or given no estimate at all: no time is shown for it. */
export const isUnknown = (part: SchedulePart) => part.status === 'running' && !isLeftUp(part) && (part.eta?.isUnknown === true || part.noEstimate === true)

/** True for a running part past the high end of its estimate (never one with no estimate yet). */
export function isOver(part: SchedulePart, now: number): boolean {
  return part.status === 'running' && !isUnknown(part) && !isLeftUp(part) && now - (part.startedAt ?? now) > part.estimateMax * MIN
}

export type PartInput = {
  id: string
  name?: string
  status?: ScheduleStatus
  detail?: string
  estimateMinutes?: number
  estimateMaxMinutes?: number
  after?: string[]
  startedMinutesAgo?: number
  /** null clears tracking. */
  track?: PartTrack | null
  /** For label-pattern tracking: count agents that started up to this many minutes ago. */
  sinceMinutesAgo?: number
  /** What the person has to do, in a few words: makes the part the person's own step. null takes it back. */
  waitingOn?: string | null
}

export type UpdateInput = {
  title?: string
  utcOffsetMinutes?: number
  replace?: boolean
  parts?: PartInput[]
  remove?: string[]
  /** The lead's own count of answers it still needs from the person; null takes the count back. */
  answersNeeded?: number | null
}

const isString = (v: unknown): v is string => typeof v === 'string'

/**
 * What a part waits on the person for, as the pane says it after "waiting on": "you", or
 * "you to run the trial by hand". Words for the person ("the user", "the owner") become "you",
 * and "the owner's approval" becomes "your approval". The word is replaced only where it stands
 * for the person: at the end, or before "to", a comma or a colon ("user testing" is left as given).
 */
export function waitWords(given: string): string {
  const text = given.replace(/\s+/g, ' ').trim().replace(/^waiting (on|for) /i, '')
  const who = '(?:the |my )?(?:person|user|owner|human|me|you)'
  const theirs = new RegExp(`^${who}['\u2019]s\\s+`, 'i')
  if (theirs.test(text)) return `your ${text.replace(theirs, '')}`.slice(0, 70).trimEnd()
  const rest = text.replace(new RegExp(`^${who}(?:\\s*[,:]\\s*|\\s+(?=to\\b)|\\s*$)`, 'i'), '')
  if (rest === '') return 'you'
  if (rest !== text) return `you ${rest}`.slice(0, 70).trimEnd()
  return text.slice(0, 70).trimEnd()
}
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The most minutes an estimate or a start may be given as: 30 days. Past it no clock time can be worked out. */
export const MAX_MINUTES = 43_200

/** Reads the tool's arguments; throws with a message the model can act on. */
export function readInput(raw: Record<string, unknown>): UpdateInput {
  const out: UpdateInput = {}
  if (raw.title !== undefined) {
    if (!isString(raw.title)) throw new Error('title must be a string')
    out.title = raw.title
  }
  if (raw.utcOffsetMinutes !== undefined) {
    if (!isNumber(raw.utcOffsetMinutes)) throw new Error('utcOffsetMinutes must be a number')
    out.utcOffsetMinutes = raw.utcOffsetMinutes
  }
  if (raw.replace !== undefined) out.replace = raw.replace === true
  if (raw.answersNeeded !== undefined) {
    if (raw.answersNeeded !== null && (!isNumber(raw.answersNeeded) || raw.answersNeeded < 0 || raw.answersNeeded > 99)) {
      throw new Error('answersNeeded must be a number from 0 to 99 (how many more answers you expect to need from the person), or null to take your count back')
    }
    out.answersNeeded = raw.answersNeeded === null ? null : Math.round(raw.answersNeeded)
  }
  if (raw.remove !== undefined) {
    if (!Array.isArray(raw.remove) || !raw.remove.every(isString)) throw new Error('remove must be a list of part ids')
    out.remove = raw.remove
  }
  if (raw.parts !== undefined) {
    if (!Array.isArray(raw.parts)) throw new Error('parts must be a list')
    out.parts = raw.parts.map((p, i): PartInput => {
      if (typeof p !== 'object' || p === null) throw new Error(`parts[${i}] must be an object`)
      const r = p as Record<string, unknown>
      if (!isString(r.id) || r.id === '') throw new Error(`parts[${i}].id is required`)
      if (r.status !== undefined && !STATUSES.includes(r.status as ScheduleStatus)) {
        throw new Error(`parts[${i}].status must be one of ${STATUSES.join(', ')}`)
      }
      for (const key of ['estimateMinutes', 'estimateMaxMinutes', 'startedMinutesAgo'] as const) {
        if (r[key] !== undefined && (!isNumber(r[key]) || (r[key] as number) < 0)) {
          throw new Error(`parts[${i}].${key} must be a number of minutes, 0 or more`)
        }
        if (r[key] !== undefined && (r[key] as number) > MAX_MINUTES) {
          throw new Error(`parts[${i}].${key} is ${r[key]} minutes, more than 30 days (${MAX_MINUTES} minutes): give it in minutes, or split the part`)
        }
      }
      if (r.after !== undefined && (!Array.isArray(r.after) || !r.after.every(isString))) {
        throw new Error(`parts[${i}].after must be a list of part ids`)
      }
      let waitingOn: string | null | undefined
      if (r.waitingOn === null || r.waitingOn === false || r.waitingOn === '') waitingOn = null
      else if (r.waitingOn === true) waitingOn = 'you'
      else if (r.waitingOn !== undefined) {
        if (!isString(r.waitingOn)) throw new Error(`parts[${i}].waitingOn must be a few words on what the person has to do (or true), or null to take it back`)
        waitingOn = waitWords(r.waitingOn)
      }
      let track: PartTrack | null | undefined
      if (r.track === null) track = null
      else if (r.track !== undefined) {
        if (typeof r.track !== 'object') throw new Error(`parts[${i}].track must be an object`)
        const t = r.track as Record<string, unknown>
        if (t.agents !== undefined && (!Array.isArray(t.agents) || !t.agents.every(isString))) {
          throw new Error(`parts[${i}].track.agents must be a list of label patterns`)
        }
        if (t.plan !== undefined && !isString(t.plan)) throw new Error(`parts[${i}].track.plan must be a string`)
        if (t.runId !== undefined && (!isString(t.runId) || t.runId === '')) throw new Error(`parts[${i}].track.runId must be a workflow run id`)
        if (t.agentIds !== undefined && (!Array.isArray(t.agentIds) || !t.agentIds.every(isString))) {
          throw new Error(`parts[${i}].track.agentIds must be a list of agent ids`)
        }
        if (t.sinceMinutesAgo !== undefined && (!isNumber(t.sinceMinutesAgo) || t.sinceMinutesAgo < 0)) {
          throw new Error(`parts[${i}].track.sinceMinutesAgo must be a number of minutes, 0 or more`)
        }
        track = {}
        if (Array.isArray(t.agents) && t.agents.length > 0) track.agents = t.agents as string[]
        if (isString(t.plan) && t.plan.trim() !== '') track.plan = t.plan
        if (isString(t.runId) && t.runId !== '') track.runId = t.runId
        if (Array.isArray(t.agentIds) && t.agentIds.length > 0) track.agentIds = t.agentIds as string[]
        if (track.agents === undefined && track.plan === undefined && track.runId === undefined && track.agentIds === undefined) track = null
      }
      return {
        id: r.id,
        name: isString(r.name) ? r.name : undefined,
        status: r.status as ScheduleStatus | undefined,
        detail: isString(r.detail) ? r.detail : undefined,
        estimateMinutes: r.estimateMinutes as number | undefined,
        estimateMaxMinutes: r.estimateMaxMinutes as number | undefined,
        after: r.after as string[] | undefined,
        startedMinutesAgo: r.startedMinutesAgo as number | undefined,
        track,
        sinceMinutesAgo: typeof r.track === 'object' && r.track !== null ? ((r.track as Record<string, unknown>).sinceMinutesAgo as number | undefined) : undefined,
        waitingOn,
      }
    })
  }
  return out
}

/** Applies an update: upserts parts by id, stamps start and finish times on status changes. */
export function apply(prev: Schedule, input: UpdateInput, now: number): Schedule {
  let parts = input.replace ? [] : [...prev.parts]
  if (input.remove) parts = parts.filter(p => !input.remove!.includes(p.id))
  for (const p of input.parts ?? []) {
    const i = parts.findIndex(x => x.id === p.id)
    const old = i >= 0 ? parts[i] : undefined
    // The person's own step: waitingOn given now, or kept while the part stays blocked. Done or failed ends it.
    const isEnded = p.status === 'done' || p.status === 'failed'
    const keepsWait = (p.status === undefined || p.status === 'blocked') && old?.status === 'blocked'
    const waitingOn = isEnded ? undefined : typeof p.waitingOn === 'string' ? p.waitingOn : p.waitingOn === null ? undefined : keepsWait ? old?.waitingOn : undefined
    const status: ScheduleStatus = typeof p.waitingOn === 'string' && !isEnded ? 'blocked' : p.status ?? old?.status ?? 'pending'
    // A part that is the person's, or is blocked, needs no estimate: nobody can time a wait.
    const isFree = waitingOn !== undefined || status === 'blocked'
    if (!old && (p.name === undefined || (p.estimateMinutes === undefined && !isFree))) {
      throw new Error(`new part "${p.id}" needs a name and estimateMinutes (a step that is the person's own takes waitingOn instead of an estimate)`)
    }
    // The person's time is never estimated: an estimate sent with waitingOn is dropped (the mod's own parts keep theirs).
    const isPersons = waitingOn !== undefined && !old?.auto
    const estimateMin = isPersons ? 0 : p.estimateMinutes ?? old?.estimateMin ?? 0
    const estimateMax = isPersons ? 0 : Math.max(estimateMin, p.estimateMaxMinutes ?? (p.estimateMinutes !== undefined ? estimateMin : old?.estimateMax ?? 0))
    // An estimate of 0 to 0 minutes on a part of work is no estimate: nothing can be timed from it.
    const hasNone = isPersons || (p.estimateMinutes === undefined && (!old || (old.noEstimate === true && p.estimateMaxMinutes === undefined))) || (!old?.auto && estimateMax === 0)
    let startedAt = old?.startedAt
    let finishedAt = old?.finishedAt
    // Work that starts after a wait starts now: the wait was not working time.
    if (old?.status === 'blocked' && status === 'running' && !old.auto) startedAt = undefined
    // On a blocked part startedMinutesAgo says how long it has waited (blockedAt, below), not when work began.
    if (p.startedMinutesAgo !== undefined && status !== 'blocked') startedAt = now - p.startedMinutesAgo * MIN
    if (status === 'running' && startedAt === undefined) startedAt = now
    if (status === 'pending' || status === 'blocked') {
      if (p.startedMinutesAgo === undefined || status === 'blocked') startedAt = undefined
      finishedAt = undefined
    }
    if (status === 'running') finishedAt = undefined
    if ((status === 'done' || status === 'failed') && (old?.status !== status || finishedAt === undefined)) {
      finishedAt = now
      startedAt = startedAt ?? now
    }
    // Done or failed set by hand holds against tracking; handing back any other status lets it follow again.
    const pinned = p.status === undefined ? old?.pinned : p.status === 'done' || p.status === 'failed'
    const track = trackFor(p, old, startedAt, now)
    const part: SchedulePart = {
      id: p.id,
      name: p.name ?? old!.name,
      status,
      detail: p.detail !== undefined ? (p.detail === '' ? undefined : p.detail) : old?.detail,
      estimateMin,
      estimateMax,
      after: p.after ?? old?.after ?? [],
      startedAt,
      finishedAt,
    }
    if (track) part.track = track
    if (pinned) part.pinned = true
    if (waitingOn !== undefined) part.waitingOn = waitingOn
    if (hasNone) part.noEstimate = true
    if (status === 'blocked') {
      // How long it has waited: from now, from startedMinutesAgo, or from when it was first blocked.
      const since = p.startedMinutesAgo !== undefined ? now - p.startedMinutesAgo * MIN : old?.status === 'blocked' ? old.blockedAt : now
      if (since !== undefined) part.blockedAt = since
    }
    if (old?.auto) {
      part.auto = true
      // An estimate the lead gives a part the mod made stands from then on (see lead.ts);
      // until then the estimator's own (and where it came from) stays.
      if (old.isEstimateSet || p.estimateMinutes !== undefined || p.estimateMaxMinutes !== undefined) part.isEstimateSet = true
      else if (old.eta !== undefined) part.eta = old.eta
    }
    if (track && old?.progress !== undefined) part.progress = old.progress
    if (track && old?.progressFrac !== undefined) part.progressFrac = old.progressFrac
    if (i >= 0) parts[i] = part
    else parts.push(part)
  }
  return {
    title: input.title ?? prev.title,
    utcOffsetMinutes: input.utcOffsetMinutes ?? prev.utcOffsetMinutes,
    parts,
    updatedAt: now,
  }
}

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  (a ?? []).length === (b ?? []).length && (a ?? []).every((x, i) => x === b![i])

/**
 * The track a part ends up with. Label patterns get `since`: agents that started before it
 * never count. It is kept while the patterns stay the same, and otherwise set to the part's
 * start (or now) less 30 minutes, or less `sinceMinutesAgo` when given.
 */
function trackFor(p: PartInput, old: SchedulePart | undefined, startedAt: number | undefined, now: number): PartTrack | undefined {
  if (p.track === null) return undefined
  const given = p.track
  if (given === undefined) {
    if (!old?.track || p.sinceMinutesAgo === undefined || !old.track.agents) return old?.track
    return { ...old.track, since: Math.min(startedAt ?? now, now) - p.sinceMinutesAgo * MIN }
  }
  const track: PartTrack = { ...given }
  delete track.since
  if (track.agents) {
    const was = old?.track
    if (p.sinceMinutesAgo !== undefined) track.since = Math.min(startedAt ?? now, now) - p.sinceMinutesAgo * MIN
    else if (was?.since !== undefined && sameList(was.agents, track.agents)) track.since = was.since
    else track.since = Math.min(startedAt ?? now, now) - SINCE_SLACK_MS
  }
  return track
}

/**
 * One line the model reads back; with the count of answers when there is one. It gives an ETA
 * only while work is running and nothing holds it; otherwise it says why there is none.
 */
export function summary(schedule: Schedule, now: number, answers?: AnswersView | null, at?: Activity): string {
  const said = answers ? ` ${answersText(answers).replace('Answers needed from you:', 'Answers still needed from the person:')} (${answers.basis.replace("Claude's own count", 'your own count').replace('Claude counted none, but it is waiting on you now', 'you counted none, but the lead is waiting on the person now')}).` : ''
  const st = standing(schedule, now, at)
  if (!st) return `The schedule is empty.${said}`
  const names = st.held.map(p => p.id).join(', ') || 'the lead'
  const eta =
    st.kind === 'done'
      ? 'all parts finished'
      : st.kind === 'person'
        ? `no finish time is shown, because it waits on the person (${names})`
        : st.kind === 'blocked'
          ? `no finish time is shown, because ${names} ${st.held.length === 1 ? 'is' : 'are'} blocked`
          : st.kind === 'idle'
            ? st.isOthersAtWork && !st.isLeadAtWork
              ? 'no finish time is shown, because no part is running (agents, runs or jobs are at work, but no part on the schedule follows them)'
              : 'no finish time is shown, because nothing is running'
            : st.endLo === undefined || st.endHi === undefined
              ? 'no finish estimate yet'
              : `ETA ${clockRange(st.endLo, st.endHi, schedule.utcOffsetMinutes)}${st.isOrLater ? ' or later' : ''} (an estimate)`
  const unknown = st.unknown.length
  const guess = unknown > 0 ? ` (${unknownText(unknown)}, so no time is counted for ${unknown === 1 ? 'it' : 'them'})` : ''
  const stalled = st.stalled.length > 0 ? ` Marked running with nothing in this session working on them (close them, or say what they wait on): ${st.stalled.map(p => p.id).join(', ')}.` : ''
  const waiting = schedule.parts.some(p => isWaiting(p) && p.auto === true) ? ' The lead is waiting on the person; its clock stands still until they answer.' : ''
  const up = st.up.length > 0 ? ` Still up in the background and not counted as work (likely a server; stop it if it is not needed): ${st.up.map(p => p.id).join(', ')}.` : ''
  return `Schedule "${schedule.title}": ${countsText(schedule.parts)}; ${eta}${guess}.${stalled}${up}${waiting}${said}`
}

/** "1 part has no estimate yet". */
export const unknownText = (n: number) => `${n} ${n === 1 ? 'part has' : 'parts have'} no estimate yet`

/** The order statuses are counted in, wherever counts show. */
const COUNT_ORDER: readonly ScheduleStatus[] = ['running', 'pending', 'blocked', 'done', 'failed']

/** "2 running, 3 pending, 1 done". */
export function countsText(parts: readonly SchedulePart[]): string {
  return COUNT_ORDER.map(s => [s, parts.filter(p => p.status === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${s}`)
    .join(', ')
}

/** The most part rows the pane draws; past it the rest fold into one line, so a long schedule stays cheap to draw. */
export const MAX_ROWS = 20

/**
 * The parts the pane draws, in schedule order with their places in it, and the ones it folds:
 * past `max` rows the earliest finished parts fold first, then the last of the others.
 */
export function rowsToDraw(parts: readonly SchedulePart[], max = MAX_ROWS): { rows: Array<{ part: SchedulePart; index: number }>; folded: SchedulePart[] } {
  const rows = parts.map((part, index) => ({ part, index }))
  if (rows.length <= max) return { rows, folded: [] }
  const finished = rows
    .filter(r => isFinished(r.part))
    .sort((a, b) => (a.part.finishedAt ?? 0) - (b.part.finishedAt ?? 0) || a.index - b.index)
  const others = rows.filter(r => !isFinished(r.part)).reverse()
  const fold = new Set<number>()
  for (const r of [...finished, ...others]) {
    if (rows.length - fold.size <= max) break
    fold.add(r.index)
  }
  return { rows: rows.filter(r => !fold.has(r.index)), folded: rows.filter(r => fold.has(r.index)).map(r => r.part) }
}

/** "12 more parts not drawn: 10 done, 2 failed". */
export function foldedText(folded: readonly SchedulePart[]): string {
  return `${folded.length} more ${folded.length === 1 ? 'part' : 'parts'} not drawn: ${countsText(folded)}`
}
