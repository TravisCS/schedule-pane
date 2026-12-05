// The lead's own estimator: how much WORKING time is left on its task list, and how many more
// answers the person is likely to have to give before the task is done. Pure rules: everything
// they see is in LeadCtx (what the transcript says up to now, and the kept history of earlier
// lists and tasks), so the same context always gives the same answer.
//
// The rules were chosen by replaying 753 real task lists:
// three designs were tried against them and came out level, so the simplest is used, with one
// learned number added so it follows the kind of work being done lately.
//
//   1. Count the steps not yet finished. The usual working time left is 27 seconds for one
//      step, and each further unfinished step multiplies that by 1.5 (3 steps about 1 minute,
//      5 steps about 2.3, 8 steps about 7.7; past 8 steps it grows in proportion to the count).
//   2. Multiply by a learned scale: for the last 100 finished lists that were not replaced,
//      compare how long each really took with what rule 1 would have said when it was set, and
//      average those ratios on a log scale. Eight imaginary lists that say "rule 1 is right"
//      are mixed in, so a few odd lists cannot swing it, and it stays between 1/4 and 4.
//   3. Multiply by 1 + (working minutes spent on this list) / 2, at most 20: a list that has
//      already run long usually has a long way to go. So a step that runs far past its time
//      pushes the estimate up smoothly; it never drops to nothing and never runs away. On the
//      lists it was tuned on, this kept the estimate about as often too long as too short
//      through a list's first hour. On the lists held back it starts short (about 0.6 to 0.7
//      times the truth in the first five minutes) and runs long later (about 2 times from 15
//      minutes to an hour), and the figure climbs while no step finishes.
//   4. Time spent waiting on the person is never counted.
//   5. The range is 0.3 to 2.5 times the middle figure. Nothing is ever below 15 seconds.
//
// How good it is, measured on the lists it was not tuned on: typically within a factor of 3
// (the rule it replaced, 5 to 15 minutes a step and waits counted as work, was a factor of 10
// off), and the range holds the truth a bit under six times in ten. Work is hard to time.
import type { ListRecord, PlanStep, TaskRecord } from '../types'

const MIN = 60_000
/** Nothing the estimator says is below this: under it the pane would only flicker. */
export const FLOOR_MS = 15_000
/** Rule 1: one unfinished step, each further one, and where multiplying gives way to proportion. */
export const ONE_STEP_MS = 27_000
export const PER_STEP = 1.5
export const MAX_STEPS = 8
/** Rule 3: the estimate grows by its own size for every this much working time on the list, up to this many times. */
export const STRETCH_MS = 2 * MIN
export const STRETCH_CAP = 20
/** Rule 5: the range around the middle figure. */
export const RANGE = { lo: 0.3, hi: 2.5 } as const
/** Rule 2: how many finished lists the scale looks at, the imaginary lists mixed in, and its bounds. */
export const SCALE_LISTS = 100
export const SCALE_PSEUDO = 8
export const SCALE_CAP = 4

/** What the estimator may see at one moment. Times are ms since the epoch. */
export type LeadCtx = {
  now: number
  /** This session, so its own earlier lists can be told from other sessions'. */
  sid: string
  /** When this list was set, its steps as of now, and the calls that completed steps since. */
  setAt: number
  steps: readonly PlanStep[]
  completions: ReadonlyArray<{ at: number; n: number }>
  /** Steps already completed in the call that set the list. */
  nDoneAtSet: number
  /** When this stretch of work's first list was set, and how many lists it has had (1 = never replaced). */
  chainStart: number
  chainLists: number
  /** The person's message that started this turn (0 when not known). */
  turnStart: number
  /** Waits on the person so far, [from, to], oldest first; an open one ends at `now`. */
  idle: ReadonlyArray<readonly [number, number]>
  /** Finished lists that ended before this one was set, oldest first. */
  history: readonly ListRecord[]
  /** The task under way and finished tasks, for the count of answers. */
  task?: { start: number; scope?: string; lists: number; steps: number; needed: number; optional: number; answered: number }
  taskHistory: readonly TaskRecord[]
}

/** Working milliseconds left, low, expected and high, and a few words on what they rest on. */
export type LeadEstimate = { lo: number; mid: number; hi: number; basis: string }

/** Working ms between two times in a context (its waits taken out). */
export function workIn(c: Pick<LeadCtx, 'idle'>, from: number, to: number): number {
  if (!(to > from)) return 0
  let lost = 0
  let covered = from
  for (const [a, b] of c.idle) {
    const lo = Math.max(a, covered)
    const hi = Math.min(b, to)
    if (hi > lo) {
      lost += hi - lo
      covered = hi
    }
  }
  return Math.max(0, to - from - lost)
}

/** Rule 1: the usual working time left with this many unfinished steps. */
export function usualFor(todo: number): number {
  const n = Math.max(1, todo)
  const usual = ONE_STEP_MS * PER_STEP ** (Math.min(n, MAX_STEPS) - 1)
  return n > MAX_STEPS ? (usual * n) / MAX_STEPS : usual
}

/**
 * Rule 2: the learned scale and how many finished lists it rests on. Newest lists first; a list
 * that was replaced (its length says little about a whole list) or had nothing left to do when
 * it was set is left out.
 */
export function scaleOf(history: readonly ListRecord[]): { scale: number; n: number } {
  let sum = 0
  let n = 0
  for (let i = history.length - 1; i >= 0 && n < SCALE_LISTS; i--) {
    const h = history[i]!
    const todo = h.n - h.nDoneAtSet
    if (todo <= 0 || h.isReplaced) continue
    sum += Math.log(Math.max(FLOOR_MS, h.totalWork) / Math.max(FLOOR_MS, usualFor(todo)))
    n += 1
  }
  if (n === 0) return { scale: 1, n: 0 }
  const scale = Math.exp(sum / (n + SCALE_PSEUDO))
  return { scale: Math.min(SCALE_CAP, Math.max(1 / SCALE_CAP, scale)), n }
}

const lists = (n: number) => `${n} earlier ${n === 1 ? 'list' : 'lists'}`

/** The working time left on the list under way (rules 1 to 5). */
export function estimateLead(c: LeadCtx): LeadEstimate {
  const todo = Math.max(1, c.steps.filter(s => s.status !== 'completed').length)
  const spent = workIn(c, c.setAt, c.now)
  const { scale, n } = scaleOf(c.history)
  const mid = Math.max(FLOOR_MS, usualFor(todo) * scale * Math.min(STRETCH_CAP, 1 + spent / STRETCH_MS))
  const basis = n === 0 ? 'a first guess from the steps left: no earlier lists to learn from yet' : `working time left, from the steps left and how long ${lists(n)} took`
  return { lo: Math.max(FLOOR_MS, mid * RANGE.lo), mid, hi: Math.max(FLOOR_MS, mid * RANGE.hi), basis }
}

/** The most finished tasks the count of answers looks back on. */
export const ANSWER_TASKS = 100

/**
 * How many more answers the person will have to give before the task is done, and what that
 * rests on: half the average number of answers a past task needed (a list sits, on average, in
 * the middle of its task), with one imaginary task that needed 2 mixed in. Every finer rule
 * tried against the real tasks (counting down from what was asked so far, wording of the steps,
 * the kind of task) was no better than this, so the number is rough and says so.
 */
export function predictAnswers(c: LeadCtx): { more: number; basis: string } {
  const past = c.taskHistory.slice(-ANSWER_TASKS)
  const mean = (past.reduce((sum, t) => sum + t.needed, 0) + 2) / (past.length + 1)
  const real = past.length === 0 ? 0 : past.reduce((sum, t) => sum + t.needed, 0) / past.length
  const basis = past.length === 0 ? 'a rough guess: no earlier tasks to go by yet' : `a rough estimate: ${past.length} earlier ${past.length === 1 ? 'task' : 'tasks'} needed ${Math.round(real * 10) / 10} ${past.length === 1 ? '' : 'each on average'}`.trimEnd()
  return { more: 0.5 * mean, basis }
}
