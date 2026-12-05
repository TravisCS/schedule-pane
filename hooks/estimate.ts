// The estimator: how long the work the mod follows by itself should take, from how long
// finished agents took. The Agents mod follows the same rules in its own code:
//   - A running agent's expected length is the median of the agents that already finished in
//     its workflow run; with none, of earlier agents with its label prefix (the part before the
//     first colon) and kind; with none, of all earlier agents of its kind; with none, no basis.
//   - The range is the 25th to 75th percentile with 3 or more durations; with 1 or 2, it is
//     0.75 to 1.5 times the median.
//   - A workflow run ends when its last running agent is expected to; a run still open with
//     every agent so far done waits one more stage of its median agent length.
// Only agents that finished done count (an error or a stop says nothing of a normal length),
// and only with real times: an end the mod settled by a guess (the engine stopped listing the
// agent, or the journal had no time) is left out, as the Agents mod leaves it out.
// The history of finished durations is kept in $.store and written only when an agent finishes.
// It keeps a label's prefix with any email address taken out, at most 40 characters.
import type { HistoryEntry, LeadHistory, ListRecord, PartEta, SchedulePart, TaskRecord, TrackedAgent } from '../types'

/** How many finished durations the history keeps (the oldest are dropped). */
export const MAX_HISTORY = 300
/** The store key of the history. */
export const HISTORY_KEY = 'history'
/**
 * The placeholder estimates, in minutes, of a part the mod made while there is no basis. They only
 * fill the part's two numbers: such a part is marked as having no estimate, and no time is shown
 * or counted for it (see isUnknown and project in plan.ts).
 */
export const RUN_GUESS = { min: 20, max: 60 } as const
export const HELPER_GUESS = { min: 5, max: 20 } as const

export type Kind = HistoryEntry['kind']

/** A workflow agent (it has a run) or a helper (any other subagent). */
export const kindOf = (agent: { runId?: string }): Kind => (agent.runId !== undefined ? 'workflow' : 'helper')

/** The longest prefix kept (the store holds it). */
const MAX_PREFIX = 40
const EMAIL = /[^\s@:"]+@[^\s@:"]+\.[a-z]{2,}/gi

/**
 * A label's prefix: the part before the first colon, trimmed and lower case ("gags" for
 * "gags:dig"), with any email address written as "email" and at most 40 characters, since it is
 * kept in the store. Both the history and every look-up use it, so they still match.
 */
export const prefixOf = (label: string): string =>
  label.split(':')[0]!.replace(EMAIL, 'email').trim().toLowerCase().slice(0, MAX_PREFIX).trim()

/** The p-th percentile (0 to 1), interpolating between the two nearest ranks; NaN with no numbers. */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return NaN
  const rank = Math.min(1, Math.max(0, p)) * (sorted.length - 1)
  const i = Math.floor(rank)
  const next = sorted[Math.min(i + 1, sorted.length - 1)]!
  return sorted[i]! + (rank - i) * (next - sorted[i]!)
}

export const median = (values: readonly number[]) => percentile(values, 0.5)

/** An expected length with its range, in milliseconds, and how many durations it rests on. */
export type Spread = { lo: number; mid: number; hi: number; n: number }

/** The range rule: 25th to 75th percentile from 3 durations, 0.75 to 1.5 times the median below that. */
export function spreadOf(durations: readonly number[]): Spread | undefined {
  const n = durations.length
  if (n === 0) return undefined
  const mid = median(durations)
  if (n < 3) return { lo: 0.75 * mid, mid, hi: 1.5 * mid, n }
  return { lo: percentile(durations, 0.25), mid, hi: percentile(durations, 0.75), n }
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`

/** How long a finished agent ran, or undefined when it did not finish done with real, usable times. */
function lengthOf(agent: TrackedAgent): number | undefined {
  if (agent.status !== 'done' || agent.endedAt === undefined || agent.isGuessed) return undefined
  const ms = agent.endedAt - agent.startedAt
  return ms > 0 ? ms : undefined
}

/** A basis for an agent's length: the spread and a few words on where it came from. */
export type Basis = Spread & { words: string }

/**
 * The expected length of an agent with this label (in this run, when it has one): this run's
 * finished agents, then the history for its prefix and kind, then for its kind; undefined with none.
 */
export function basisFor(probe: { label: string; runId?: string }, agents: readonly TrackedAgent[], history: readonly HistoryEntry[]): Basis | undefined {
  if (probe.runId !== undefined) {
    const mates = agents.flatMap(a => (a.runId === probe.runId ? [lengthOf(a)] : [])).filter((ms): ms is number => ms !== undefined)
    const s = spreadOf(mates)
    if (s) return { ...s, words: `estimate from ${plural(s.n, 'finished agent')} in this run` }
  }
  const kind = kindOf(probe)
  const noun = kind === 'workflow' ? 'agent' : 'helper'
  const prefix = prefixOf(probe.label)
  if (prefix !== '') {
    const s = spreadOf(history.filter(h => h.kind === kind && h.prefix === prefix).map(h => h.ms))
    if (s) return { ...s, words: `estimate from history: ${plural(s.n, `earlier "${prefix.slice(0, 24)}" ${noun}`)}` }
  }
  const s = spreadOf(history.filter(h => h.kind === kind).map(h => h.ms))
  if (s) return { ...s, words: `estimate from history: ${plural(s.n, kind === 'workflow' ? 'earlier workflow agent' : 'earlier helper')}` }
  return undefined
}

/** When the followed work should end (ms since the epoch), or that there is nothing to go on. */
export type Estimate = { isUnknown: true } | { isUnknown?: false; endLo: number; endMid: number; endHi: number; words: string; note?: string }

/**
 * When the agents a part follows should be done. Running agents: each ends its expected length
 * after it started, and the part ends with the last of them. None running while the run is still
 * open: one more stage, of the run's agent length, after the last agent ended (or the run started).
 */
export function estimateAgents(
  found: readonly TrackedAgent[],
  run: { runId: string; isOpen: boolean; startedAt: number } | undefined,
  agents: readonly TrackedAgent[],
  history: readonly HistoryEntry[],
): Estimate {
  const running = found.filter(a => a.status === 'running').sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1))
  if (running.length > 0) {
    let best: Extract<Estimate, { endLo: number }> | undefined
    for (const a of running) {
      const b = basisFor(a, agents, history)
      if (!b) return { isUnknown: true }
      const lo = a.startedAt + b.lo
      const mid = a.startedAt + b.mid
      const hi = a.startedAt + b.hi
      if (!best) best = { endLo: lo, endMid: mid, endHi: hi, words: b.words }
      else {
        best.endLo = Math.max(best.endLo, lo)
        best.endHi = Math.max(best.endHi, hi)
        if (mid > best.endMid) {
          best.endMid = mid
          best.words = b.words
        }
      }
    }
    return best!
  }
  if (!run?.isOpen) return { isUnknown: true }
  const ended = found.filter(a => a.endedAt !== undefined).sort((a, b) => a.endedAt! - b.endedAt! || (a.id < b.id ? -1 : 1))
  const last = ended[ended.length - 1]
  const b = basisFor({ label: last?.label ?? '', runId: run.runId }, agents, history)
  if (!b) return { isUnknown: true }
  const from = last?.endedAt ?? run.startedAt
  return { endLo: from + b.lo, endMid: from + b.mid, endHi: from + b.hi, words: b.words, note: last ? 'next stage expected' : 'first stage expected' }
}

/** Minutes from `start` to `at`, to the second, never below zero. */
const minutesFrom = (start: number, at: number) => Math.max(0, Math.round((at - start) / 1000) / 60)

/**
 * The part with the estimate written in: its low and high ends as estimateMin and estimateMax
 * (minutes from its start) and where they came from. With no basis it says it has no estimate
 * yet; its two numbers are then RUN_GUESS or HELPER_GUESS, which are never shown or counted.
 */
export function withEstimate(part: SchedulePart, estimate: Estimate): SchedulePart {
  const start = part.startedAt
  if (estimate.isUnknown || start === undefined) {
    const guess = part.track?.runId !== undefined ? RUN_GUESS : HELPER_GUESS
    return { ...part, estimateMin: guess.min, estimateMax: guess.max, eta: { basis: 'no estimate yet', isUnknown: true } }
  }
  const lo = minutesFrom(start, estimate.endLo)
  const eta: PartEta = { basis: estimate.words, midMin: minutesFrom(start, estimate.endMid) }
  if (estimate.note !== undefined) eta.note = estimate.note
  return { ...part, estimateMin: lo, estimateMax: Math.max(lo, minutesFrom(start, estimate.endHi)), eta }
}

const byEnd = (a: HistoryEntry, b: HistoryEntry) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * The history with every agent that finished done and is not in it yet, oldest first, keeping the
 * newest MAX_HISTORY by end time. The same list (the same object) when nothing new finished, so
 * the caller writes the store only on a finish. An agent dropped for its age stays dropped.
 */
export function withFinished(history: HistoryEntry[], agents: readonly TrackedAgent[]): HistoryEntry[] {
  const known = new Set(history.map(h => h.id))
  const added: HistoryEntry[] = []
  for (const a of agents) {
    const ms = lengthOf(a)
    if (ms === undefined || known.has(a.id)) continue
    known.add(a.id)
    added.push({ id: a.id, prefix: prefixOf(a.label), kind: kindOf(a), ms, at: a.endedAt! })
  }
  if (added.length === 0) return history
  const next = [...history, ...added].sort(byEnd).slice(-MAX_HISTORY)
  const isSame = next.length === history.length && next.every((h, i) => h.id === history[i]!.id)
  return isSame ? history : next
}

/** The history as the store holds it: well-formed entries only, oldest first, at most MAX_HISTORY. */
export function readHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return []
  const out: HistoryEntry[] = []
  const seen = new Set<string>()
  for (const r of raw as Array<Record<string, unknown>>) {
    if (typeof r !== 'object' || r === null) continue
    const { id, prefix, kind, ms, at } = r
    if (typeof id !== 'string' || seen.has(id) || typeof prefix !== 'string' || (kind !== 'workflow' && kind !== 'helper')) continue
    if (typeof ms !== 'number' || !Number.isFinite(ms) || !(ms > 0) || typeof at !== 'number' || !Number.isFinite(at)) continue
    seen.add(id)
    // Cleaned again on the way in (no email, at most 40 characters), whatever wrote it.
    out.push({ id, prefix: prefixOf(prefix), kind, ms, at })
  }
  return out.sort(byEnd).slice(-MAX_HISTORY)
}

/**
 * Two histories as one: every entry of either (by id), the newest MAX_HISTORY by end time. Each
 * finish learns on top of the last, so this is the newer of the two, in whatever order they come.
 */
export function mergeHistory(a: readonly HistoryEntry[], b: readonly HistoryEntry[]): HistoryEntry[] {
  const byId = new Map<string, HistoryEntry>()
  for (const h of [...a, ...b]) if (!byId.has(h.id)) byId.set(h.id, h)
  return [...byId.values()].sort(byEnd).slice(-MAX_HISTORY)
}

/** Steps the lead's task list completed at one time. */
export type Completion = { at: number; n: number }

// ---- The lead's own history: finished task lists and tasks (see lead.ts), kept in the store.

/** The store key of the lead's history, and how many of each it keeps (the oldest are dropped). */
export const LEAD_HISTORY_KEY = 'leadHistory'
export const MAX_LISTS = 300
export const MAX_TASKS = 100
/** The most steps of one list a record keeps a length for. */
const MAX_STEPS_KEPT = 60

const byAt = <T extends { at: number; id: string }>(a: T, b: T) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
/** The part of a record's id a copy of the same transcript lines shares: the time after the session id. */
const stampOf = (id: string) => id.slice(id.lastIndexOf(':') + 1)
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 120

/** The lead's history as the store holds it: well-formed records only, oldest first, capped. */
export function readLeadHistory(raw: unknown): LeadHistory {
  const given = typeof raw === 'object' && raw !== null ? (raw as { lists?: unknown; tasks?: unknown }) : {}
  const lists: ListRecord[] = []
  const tasks: TaskRecord[] = []
  const seen = new Set<string>()
  for (const r of (Array.isArray(given.lists) ? given.lists : []) as Array<Record<string, unknown>>) {
    if (typeof r !== 'object' || r === null) continue
    const { id, sid, setAt, at, n, nDoneAtSet, stepWork, totalWork, isReplaced, curWorkAtEnd } = r
    if (!isText(id) || seen.has(`l:${stampOf(id)}`) || typeof sid !== 'string' || sid.length > 80) continue
    if (!isCount(setAt) || !isCount(at) || !isCount(n) || n < 1 || !isCount(nDoneAtSet) || !isCount(totalWork) || !isCount(curWorkAtEnd)) continue
    if (!Array.isArray(stepWork) || !stepWork.every(isCount)) continue
    seen.add(`l:${stampOf(id)}`)
    lists.push({ id, sid, setAt, at, n, nDoneAtSet, stepWork: (stepWork as number[]).slice(0, MAX_STEPS_KEPT), totalWork, isReplaced: isReplaced === true, curWorkAtEnd })
  }
  for (const r of (Array.isArray(given.tasks) ? given.tasks : []) as Array<Record<string, unknown>>) {
    if (typeof r !== 'object' || r === null) continue
    const { id, sid, at, lists: n, steps, needed, optional, scope } = r
    if (!isText(id) || seen.has(`t:${stampOf(id)}`) || typeof sid !== 'string' || sid.length > 80) continue
    if (!isCount(at) || !isCount(n) || !isCount(steps) || !isCount(needed) || !isCount(optional)) continue
    seen.add(`t:${stampOf(id)}`)
    const task: TaskRecord = { id, sid, at, lists: n, steps, needed, optional }
    if (scope === 'first_task' || scope === 'new_task' || scope === 'continuation') task.scope = scope
    tasks.push(task)
  }
  return mergeLeadHistory({ lists: [], tasks: [] }, { lists, tasks })
}

/**
 * Two histories as one: every record of either (by id; `b`'s wins, being the later look at the
 * same list or task), the newest of each by end time. The same object as `a` when `b` adds nothing.
 */
export function mergeLeadHistory(a: LeadHistory, b: LeadHistory): LeadHistory {
  const join = <T extends { at: number; id: string }>(x: readonly T[], y: readonly T[], max: number): T[] => {
    const byKey = new Map<string, T>()
    for (const r of [...x, ...y]) {
      // The same list or task seen again (a fork's copy, or a later look at a task still under way): the later record stands.
      const old = byKey.get(stampOf(r.id))
      if (!old || r.at > old.at) byKey.set(stampOf(r.id), r)
    }
    return [...byKey.values()].sort(byAt).slice(-max)
  }
  const lists = join(a.lists, b.lists, MAX_LISTS)
  const tasks = join(a.tasks, b.tasks, MAX_TASKS)
  const same = JSON.stringify(lists) === JSON.stringify(a.lists) && JSON.stringify(tasks) === JSON.stringify(a.tasks)
  return same ? a : { lists, tasks }
}
