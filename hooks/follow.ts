// Tracking, live: agents starting and ending, workflow runs starting, and the desktop task
// list, carried onto the schedule's tracked parts. The rules themselves are in track.ts, the
// estimates in estimate.ts, fed by the history of finished agents kept here.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { HistoryEntry, LeadHistory, TrackedAgent, WorkflowRun } from '../types'
import { HISTORY_KEY, LEAD_HISTORY_KEY, mergeHistory, mergeLeadHistory, readHistory, readLeadHistory, withFinished } from './estimate'
import { INITIAL, openPane, quietly } from './state'
import { applyPlanCall, derive, endAgent, noteRun, runName, settle, startAgent, withAutoPart, withRunPart } from './track'
import type { PlanCall } from './track'

const schedule = atom({ plugin: 'eta-schedule', key: 'schedule' } as const, INITIAL.schedule)
const agents = atom({ plugin: 'eta-schedule', key: 'agents' } as const, INITIAL.agents)
const plan = atom({ plugin: 'eta-schedule', key: 'plan' } as const, INITIAL.plan)
const runs = atom({ plugin: 'eta-schedule', key: 'runs' } as const, INITIAL.runs)
const history = atom({ plugin: 'eta-schedule', key: 'history' } as const, INITIAL.history)
const leadHistory = atom({ plugin: 'eta-schedule', key: 'leadHistory' } as const, INITIAL.leadHistory)

/** Moves every tracked part to what tracking says now (no write when nothing changed). */
export async function syncTracked($: EngineInterface): Promise<void> {
  const seen = await read($, agents)
  const steps = await read($, plan)
  const known = await read($, runs)
  const lengths = await read($, history)
  const t = await $.clock.now()
  await update($, schedule, prev => derive(prev, seen, steps, t, known, lengths) ?? prev)
}

/** Whether the kept history was read this load: until it is, nothing is learned, so the store is never overwritten with less. */
const kept = { isLoaded: false }

/** Reads the history of finished agents from the store (at session start). */
export async function loadHistory($: EngineInterface): Promise<void> {
  const raw = await $.store.get(HISTORY_KEY)
  const list = readHistory(raw)
  await update($, history, () => list)
  kept.isLoaded = true
}

/**
 * The history's store writes, one at a time. `toWrite` is everything learned so far (the union
 * of what each finish learned), and the one write under way takes up whatever is newer when it
 * lands: a slow write never leaves the store a finish behind, and finishes that come while one
 * is under way share one more write. A write that never answers holds up only its own caller.
 * Each write keeps what the store already holds (another session's finishes, since the history
 * is one for every project), so sessions running side by side do not wipe out each other's.
 */
const saving: { isBusy: boolean; toWrite?: HistoryEntry[]; written?: HistoryEntry[] } = { isBusy: false }

async function writeHistory($: EngineInterface): Promise<void> {
  if (saving.isBusy) return
  saving.isBusy = true
  try {
    while (saving.toWrite !== undefined && saving.toWrite !== saving.written) {
      const value = saving.toWrite
      const stored = await $.store.get(HISTORY_KEY).then(
        raw => readHistory(raw),
        () => undefined,
      )
      // The store could not be read: no write, so what it holds is never overwritten with less; the next finish tries again.
      if (stored === undefined) break
      saving.written = value
      await $.store.set(HISTORY_KEY, mergeHistory(stored, value)).catch(() => undefined)
    }
  } finally {
    saving.isBusy = false
  }
}

/**
 * Adds the agents that finished done since the last look to the history, and writes the store
 * only then: on a finish, never on a tick or a draw (the store file is rewritten whole).
 */
export async function learnFinished($: EngineInterface): Promise<void> {
  // A load that failed at session start is tried again here; until one works, nothing is learned.
  if (!kept.isLoaded) await loadHistory($).catch(() => undefined)
  if (!kept.isLoaded) return
  const seen = await read($, agents)
  const had = await read($, history)
  if (withFinished(had, seen) === had) return
  let isNew = false
  const next = await update($, history, prev => {
    const grown = withFinished(prev, seen)
    isNew = grown !== prev
    return grown
  })
  if (!isNew) return
  saving.toWrite = saving.toWrite ? mergeHistory(saving.toWrite, next) : next
  await writeHistory($)
}

/** Whether the lead's kept history was read this load: until it is, nothing is written, so the store is never overwritten with less. */
const keptLead = { isLoaded: false }

/** Reads the lead's history (finished task lists and tasks) from the store, at session start. */
export async function loadLeadHistory($: EngineInterface): Promise<void> {
  const raw = await $.store.get(LEAD_HISTORY_KEY)
  const stored = readLeadHistory(raw)
  // What this load already learned (a scan that ran first) is kept on top of what the store holds.
  await update($, leadHistory, prev => mergeLeadHistory(stored, prev))
  keptLead.isLoaded = true
}

/**
 * The lead history's store writes, one at a time, each keeping what the store already holds
 * (see writeHistory). Two sessions that finish a list within the same few milliseconds can still
 * lose one of the two records from the store until the losing session's next finish writes its
 * history again: the read and the write are not one step across processes.
 */
const savingLead: { isBusy: boolean; toWrite?: LeadHistory; written?: LeadHistory } = { isBusy: false }

async function writeLeadHistory($: EngineInterface): Promise<void> {
  if (savingLead.isBusy) return
  savingLead.isBusy = true
  try {
    while (savingLead.toWrite !== undefined && savingLead.toWrite !== savingLead.written) {
      const value = savingLead.toWrite
      const stored = await $.store.get(LEAD_HISTORY_KEY).then(
        raw => readLeadHistory(raw),
        () => undefined,
      )
      // The store could not be read: no write, so what it holds is never overwritten with less; the next finish tries again.
      if (stored === undefined) break
      savingLead.written = value
      const merged = mergeLeadHistory(stored, value)
      // Nothing the store lacks: no write (a reload reads the same transcript again and learns nothing new).
      if (merged === stored) continue
      await $.store.set(LEAD_HISTORY_KEY, merged).catch(() => undefined)
    }
  } finally {
    savingLead.isBusy = false
  }
}

/**
 * Adds task lists and tasks of the lead's that finished to its history, and writes the store
 * only when one is new: on a list or a task ending, never on a tick or a draw.
 */
export async function learnLead($: EngineInterface, learned: LeadHistory): Promise<void> {
  if (learned.lists.length === 0 && learned.tasks.length === 0) return
  if (!keptLead.isLoaded) await loadLeadHistory($).catch(() => undefined)
  let isNew = false
  const next = await update($, leadHistory, prev => {
    const grown = mergeLeadHistory(prev, learned)
    isNew = grown !== prev
    return grown
  })
  // A history that could not be read yet is learned in memory only; the store is written once it has been read.
  if (!isNew || !keptLead.isLoaded) return
  savingLead.toWrite = savingLead.toWrite ? mergeLeadHistory(savingLead.toWrite, next) : next
  await writeLeadHistory($)
}

/** An agent started (workflow agents too, with their label as the description and their run's id). */
export async function noteSpawn($: EngineInterface, id: string, label: string, runId: string | undefined): Promise<void> {
  const t = await $.clock.now()
  const agent: TrackedAgent = { id, label, status: 'running', startedAt: t }
  if (runId) agent.runId = runId
  await update($, agents, list => startAgent(list, agent))
  // An agent nothing follows gets a part of its own (its workflow run's, or a helper's).
  const seen = await read($, agents)
  const known = await read($, runs)
  let isAdded = false
  await update($, schedule, prev => {
    const next = settle(prev, withAutoPart(prev, seen, agent, known, t), seen, t)
    isAdded = next !== undefined
    return next ?? prev
  })
  if (isAdded) quietly(openPane($))
  await syncTracked($)
}

/** An agent's loop ended; an error or an interruption counts as failed. */
export async function noteAgentEnd($: EngineInterface, id: string, status: 'done' | 'failed'): Promise<void> {
  const t = await $.clock.now()
  await update($, agents, list => endAgent(list, id, status, t))
  await learnFinished($)
  await syncTracked($)
}

/**
 * A Workflow call started a run: its part goes up at once, named from the script's
 * description, before its first agent spawns. `ran` is the call's answer, which names the run.
 */
export async function noteWorkflow($: EngineInterface, call: Record<string, unknown>, ran: unknown): Promise<void> {
  const m = /\bwf_[a-z0-9]+-[a-z0-9]+\b/.exec(JSON.stringify(ran) ?? '')
  if (!m) return
  const script = typeof call.script === 'string' ? call.script : ''
  const file = typeof call.scriptPath === 'string' ? (call.scriptPath.split('/').pop() ?? '').replace(/\.[a-z]+$/i, '') : undefined
  const desc = /\bdescription:\s*(['"\x60])(.*?)\1/.exec(script)?.[2]
  const name = /\bname:\s*(['"\x60])(.*?)\1/.exec(script)?.[2] ?? (typeof call.name === 'string' ? call.name : file)
  const t = await $.clock.now()
  const run: WorkflowRun = { runId: m[0], name: runName(desc, name), startedAt: t }
  await update($, runs, list => noteRun(list, run))
  const seen = await read($, agents)
  await update($, schedule, prev => settle(prev, withRunPart(prev, run, t), seen, t) ?? prev)
  await syncTracked($)
  quietly(openPane($))
}

/** One update_plan call of the desktop task list. */
export async function notePlanCall($: EngineInterface, call: PlanCall): Promise<void> {
  await update($, plan, list => applyPlanCall(list, call))
  await syncTracked($)
}

/** The wrap-up that checks the whole task list off. */
export async function noteWrapUp($: EngineInterface): Promise<void> {
  await update($, plan, list => list.map(step => ({ ...step, status: 'completed' as const })))
  await syncTracked($)
}

const LIVE = new Set(['pending', 'running', 'waiting', 'idle'])

/**
 * Settles ordinary subagents (not workflow agents, which $.agent.list() leaves out) whose end
 * slipped past the mod, from what the engine lists. Cheap: no process, and only while such an
 * agent is still recorded as running.
 */
export async function reconcileList($: EngineInterface): Promise<void> {
  const open = (await read($, agents)).filter(a => a.status === 'running' && a.runId === undefined)
  if (open.length === 0) return
  const live = await $.agent.list()
  const t = await $.clock.now()
  let isChanged = false
  await update($, agents, list =>
    list.map(a => {
      if (a.status !== 'running' || a.runId !== undefined) return a
      const found = live.find(x => x.id === a.id)
      if (found && LIVE.has(found.status)) return a
      isChanged = true
      // The end was not heard, so its time is a guess: settled, but never a length to estimate from.
      return { ...a, status: found && (found.status === 'failed' || found.status === 'killed') ? 'failed' : 'done', endedAt: t, isGuessed: true }
    }),
  )
  if (!isChanged) return
  await learnFinished($)
  await syncTracked($)
}
