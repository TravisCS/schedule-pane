// Keeps tracked schedule parts up to date by themselves. Agents are seen live through
// agent.spawn and turn.complete (workflow agents included: they are raised there with
// their workflow label as the description, though $.agent.list() leaves them out), and
// backfilled from the session's workflow journals by a small scan every few minutes, for
// agents that started before the mod loaded and for runs that were stopped. The desktop
// task list is followed through its update_plan calls.
import type { HistoryEntry, PartTrack, PlanStep, Schedule, SchedulePart, TrackedAgent, WorkflowRun } from '../types'
import { HELPER_GUESS, RUN_GUESS, estimateAgents, withEstimate } from './estimate'

/** How many agents the mod remembers (the oldest fall off). */
export const MAX_AGENTS = 300

const MIN = 60_000
/** A part set up with label patterns counts agents that started up to this long before (30 minutes). */
export const SINCE_SLACK_MS = 30 * MIN
/** A finished part the mod made by itself leaves the pane this long after it ends (2 hours). */
export const AUTO_KEEP_MS = 120 * MIN
/** At most this many parts the mod made by itself stay on the pane (the oldest finished go first). */
export const MAX_AUTO = 12
/** A run with no end file and no agent activity for this long counts as stopped (30 minutes). */
export const STALE_MS = 30 * MIN

/** A label pattern as a regular expression: `*` any run, `?` one character, any case. */
export function globRegex(pattern: string): RegExp {
  const body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${body}$`, 'i')
}

/**
 * The agents whose label matches any pattern, newest per label: a label reused by a
 * later run (a restarted workflow) counts once, as its latest agent. Agents that started
 * before `since` never count: an earlier run's agents with the same labels are not this
 * part's work.
 */
export function matching(agents: readonly TrackedAgent[], patterns: readonly string[], since?: number): TrackedAgent[] {
  const res = patterns.map(globRegex)
  const newest = new Map<string, TrackedAgent>()
  for (const a of agents) {
    if (since !== undefined && a.startedAt < since) continue
    if (!res.some(r => r.test(a.label))) continue
    const have = newest.get(a.label.toLowerCase())
    if (!have || a.startedAt >= have.startedAt) newest.set(a.label.toLowerCase(), a)
  }
  return [...newest.values()]
}

/** Every agent a track follows: by label pattern (from `since`), by workflow run and by id. */
export function followed(track: PartTrack, agents: readonly TrackedAgent[]): TrackedAgent[] {
  const out = new Map<string, TrackedAgent>()
  if (track.agents) for (const a of matching(agents, track.agents, track.since)) out.set(a.id, a)
  if (track.runId !== undefined) for (const a of agents) if (a.runId === track.runId) out.set(a.id, a)
  if (track.agentIds) for (const a of agents) if (track.agentIds.includes(a.id)) out.set(a.id, a)
  return [...out.values()]
}

/** True when the track follows agents (not only a task-list step). */
export const followsAgents = (track: PartTrack | undefined) =>
  track !== undefined && ((track.agents?.length ?? 0) > 0 || track.runId !== undefined || (track.agentIds?.length ?? 0) > 0)

/** The task-list step a part follows: the first whose text contains `text`, any case. */
export function planStepFor(plan: readonly PlanStep[], text: string): PlanStep | undefined {
  const want = text.trim().toLowerCase()
  return plan.find(step => step.content.toLowerCase().includes(want))
}

type Auto = {
  status: 'running' | 'done' | 'failed'
  startedAt?: number
  finishedAt?: number
  progress?: string
  progressFrac?: number
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What tracking says a part's state is, or undefined when nothing it follows has started. */
export function autoFor(part: SchedulePart, agents: readonly TrackedAgent[], plan: readonly PlanStep[], now: number, runs: readonly WorkflowRun[] = []): Auto | undefined {
  const t = part.track
  if (!t) return undefined
  if (followsAgents(t)) {
    const found = followed(t, agents)
    // A workflow run is over only when the run itself ends: between its stages every
    // agent so far can be done while the next stage is still to come.
    const run = t.runId !== undefined ? runs.find(r => r.runId === t.runId) : undefined
    const runOpen = run !== undefined && run.endedAt === undefined
    if (found.length === 0 && runOpen) return { status: 'running', startedAt: run.startedAt, progress: 'starting' }
    if (found.length === 0 && run?.endedAt !== undefined && run.status !== undefined) {
      const word = run.status === 'failed' ? 'failed' : 'done'
      return { status: word, startedAt: run.startedAt ?? run.endedAt, finishedAt: run.endedAt, progress: run.stale ? 'run stopped (silent 30m, no end recorded)' : `run ${word === 'done' ? 'finished' : 'stopped or failed'}`, progressFrac: 1 }
    }
    if (found.length > 0) {
      const n = found.length
      const done = found.filter(a => a.status === 'done').length
      const failed = found.filter(a => a.status === 'failed').length
      const startedAt = Math.min(...found.map(a => a.startedAt), run?.startedAt ?? Infinity)
      const failedNote = failed > 0 ? `, ${failed} failed` : ''
      if (run?.endedAt !== undefined && run.status !== undefined) {
        // The run's own end decides: a run that finished counts as done even if one of its
        // agents came back empty, and agents of a run that stopped are not still working.
        const word = run.status === 'failed' ? 'failed' : 'done'
        const how = run.stale ? 'stopped (silent 30m, no end recorded)' : word === 'done' ? 'finished' : 'stopped or failed'
        return { status: word, startedAt, finishedAt: run.endedAt, progress: `run ${how}, ${done} of ${plural(n, 'agent')} done${failedNote}`, progressFrac: 1 }
      }
      if (done + failed < n) {
        return { status: 'running', startedAt, progress: `${done} of ${plural(n, 'agent')} done${failedNote}`, progressFrac: (done + failed) / n }
      }
      if (runOpen) {
        return { status: 'running', startedAt, progress: `${done} of ${plural(n, 'agent')} done${failedNote}, run still going`, progressFrac: (done + failed) / n }
      }
      const finishedAt = Math.max(...found.map(a => a.endedAt ?? now))
      if (failed > 0) return { status: 'failed', startedAt, finishedAt, progress: `${failed} of ${plural(n, 'agent')} failed`, progressFrac: 1 }
      return { status: 'done', startedAt, finishedAt, progress: n === 1 ? '1 agent done' : `all ${n} agents done`, progressFrac: 1 }
    }
  }
  if (t.plan) {
    const step = planStepFor(plan, t.plan)
    if (step?.status === 'in_progress') return { status: 'running' }
    if (step?.status === 'completed') return { status: 'done' }
  }
  return undefined
}

/**
 * A running part the mod made, with its estimate from the estimator (see estimate.ts); a
 * finished one drops it. A part the lead re-estimated (isEstimateSet) keeps the lead's numbers.
 */
export function estimated(part: SchedulePart, agents: readonly TrackedAgent[], runs: readonly WorkflowRun[], history: readonly HistoryEntry[]): SchedulePart {
  if (!part.auto || part.isEstimateSet || !part.track || !followsAgents(part.track)) return part
  if (part.status !== 'running') {
    if (part.eta === undefined) return part
    const rest = { ...part }
    delete rest.eta
    return rest
  }
  const runId = part.track.runId
  const run = runId !== undefined ? runs.find(r => r.runId === runId) : undefined
  const open = run && runId !== undefined ? { runId, isOpen: run.endedAt === undefined, startedAt: run.startedAt ?? part.startedAt ?? 0 } : undefined
  return withEstimate(part, estimateAgents(followed(part.track, agents), open, agents, history))
}

/**
 * The schedule with every tracked part moved to what tracking says, or undefined when
 * nothing changes. A part pinned by hand (done or failed) is left as it is. The mod's own
 * parts take their estimates from the estimator, fed by `history` (finished agents' lengths).
 */
export function derive(
  schedule: Schedule,
  agents: readonly TrackedAgent[],
  plan: readonly PlanStep[],
  now: number,
  runs: readonly WorkflowRun[] = [],
  history: readonly HistoryEntry[] = [],
): Schedule | undefined {
  let changed = false
  const moved = schedule.parts.map(part => {
    // The person's own step is theirs to end: tracking never moves it while it waits on them (the lead sets it done).
    if (part.pinned || !part.track || (part.status === 'blocked' && part.waitingOn !== undefined)) return part
    const auto = autoFor(part, agents, plan, now, runs)
    if (!auto) return part
    const next: SchedulePart = { ...part, status: auto.status }
    if (auto.status === 'running') {
      delete next.finishedAt
      const kept = part.status === 'running' ? part.startedAt : undefined
      next.startedAt = auto.startedAt === undefined ? kept ?? now : Math.min(kept ?? auto.startedAt, auto.startedAt)
    } else {
      next.startedAt = auto.startedAt ?? part.startedAt ?? now
      next.finishedAt = auto.finishedAt ?? (part.status === auto.status && part.finishedAt !== undefined ? part.finishedAt : now)
    }
    if (auto.progress !== undefined) next.progress = auto.progress
    if (auto.progressFrac !== undefined) next.progressFrac = auto.progressFrac
    const sized = estimated(next, agents, runs, history)
    if (JSON.stringify(sized) === JSON.stringify(part)) return part
    changed = true
    return sized
  })
  const parts = tidyAuto(moved, agents, now)
  if (parts !== moved) changed = true
  return changed ? { ...schedule, parts, updatedAt: now } : undefined
}

/**
 * Keeps the parts the mod made by itself tidy: a finished one leaves AUTO_KEEP_MS after it
 * ended, a run's part leaves once a part the lead set up follows that run's agents (the lead
 * took it over), and only the newest MAX_AUTO stay. Returns the same list when nothing goes.
 */
export function tidyAuto(parts: SchedulePart[], agents: readonly TrackedAgent[], now: number): SchedulePart[] {
  const own = parts.filter(p => !p.auto && followsAgents(p.track))
  const takenOver = (p: SchedulePart) => {
    const runId = p.track?.runId
    if (runId === undefined) return false
    const ids = new Set(agents.filter(a => a.runId === runId).map(a => a.id))
    return own.some(o => followed(o.track!, agents).some(a => ids.has(a.id)))
  }
  const isOld = (p: SchedulePart) => (p.status === 'done' || p.status === 'failed') && now - (p.finishedAt ?? now) > AUTO_KEEP_MS
  let kept = parts.filter(p => !p.auto || (!isOld(p) && !takenOver(p)))
  const autos = kept.filter(p => p.auto)
  if (autos.length > MAX_AUTO) {
    const finished = autos.filter(p => p.status === 'done' || p.status === 'failed').sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0))
    const drop = new Set(finished.slice(0, autos.length - MAX_AUTO).map(p => p.id))
    kept = kept.filter(p => !drop.has(p.id))
  }
  return kept.length === parts.length ? parts : kept
}

/**
 * A change to the schedule with the mod's own parts tidied (see tidyAuto), or undefined when
 * that leaves the parts as they were: a part added and at once tidied away (a run's part the
 * lead already follows, a finished part past the cap) is no change, so nothing is written.
 */
export function settle(prev: Schedule, next: Schedule | undefined, agents: readonly TrackedAgent[], now: number): Schedule | undefined {
  if (next === undefined) return undefined
  const parts = tidyAuto(next.parts, agents, now)
  const isSame = parts.length === prev.parts.length && parts.every((p, i) => p === prev.parts[i] || JSON.stringify(p) === JSON.stringify(prev.parts[i]))
  if (isSame) return undefined
  return parts === next.parts ? next : { ...next, parts }
}

/** The short name a run's part takes: its description up to the first colon, at most 60 characters. */
export function runName(description: string | undefined, name: string | undefined): string {
  const words = (description ?? '').split(':')[0]!.trim()
  const text = words !== '' ? words : (name ?? '').replace(/[-_]+/g, ' ').trim()
  if (text === '') return 'Workflow run'
  if (text.length <= 60) return text
  const cut = text.slice(0, 60)
  const space = cut.lastIndexOf(' ')
  return `${space > 30 ? cut.slice(0, space) : cut}...`
}

/**
 * The schedule with a part of its own for an agent nothing follows yet: a workflow agent
 * gets its run's part ("run-<runId>"), any other agent (a helper) one of its own
 * ("agent-<id>"). Undefined when a part already follows it, or the lead's parts follow
 * other agents of its run (the lead is tracking that run by hand).
 */
export function withAutoPart(schedule: Schedule, agents: readonly TrackedAgent[], agent: TrackedAgent, runs: readonly WorkflowRun[], now: number): Schedule | undefined {
  const isFollowed = (p: SchedulePart, a: TrackedAgent) => p.track !== undefined && followed(p.track, [a]).length > 0
  if (schedule.parts.some(p => isFollowed(p, agent))) return undefined
  if (agent.runId !== undefined) {
    const id = `run-${agent.runId}`
    if (schedule.parts.some(p => p.id === id || p.track?.runId === agent.runId)) return undefined
    const mates = agents.filter(a => a.runId === agent.runId)
    if (schedule.parts.some(p => !p.auto && mates.some(a => isFollowed(p, a)))) return undefined
    const run = runs.find(r => r.runId === agent.runId)
    const prefix = agent.label.split(':')[0]!.trim()
    return withPart(schedule, {
      id,
      name: run?.name ?? (prefix !== '' ? `Workflow: ${prefix}` : 'Workflow run'),
      status: 'running',
      estimateMin: RUN_GUESS.min,
      estimateMax: RUN_GUESS.max,
      after: [],
      startedAt: Math.min(now, agent.startedAt, run?.startedAt ?? Infinity),
      track: { runId: agent.runId },
      auto: true,
    }, now)
  }
  return withPart(schedule, {
    id: `agent-${agent.id}`,
    name: `Helper: ${agent.label}`.slice(0, 80),
    status: 'running',
    estimateMin: HELPER_GUESS.min,
    estimateMax: HELPER_GUESS.max,
    after: [],
    startedAt: Math.min(now, agent.startedAt),
    track: { agentIds: [agent.id] },
    auto: true,
  }, now)
}

/** The schedule with a run's part, made when the Workflow call starts it (before any agent). */
export function withRunPart(schedule: Schedule, run: WorkflowRun, now: number): Schedule | undefined {
  const id = `run-${run.runId}`
  if (schedule.parts.some(p => p.id === id || p.track?.runId === run.runId)) return undefined
  return withPart(schedule, {
    id,
    name: run.name,
    status: 'running',
    estimateMin: RUN_GUESS.min,
    estimateMax: RUN_GUESS.max,
    after: [],
    startedAt: run.startedAt ?? now,
    track: { runId: run.runId },
    auto: true,
  }, now)
}

const withPart = (schedule: Schedule, part: SchedulePart, now: number): Schedule => ({ ...schedule, parts: [...schedule.parts, part], updatedAt: now })

/** Adds or updates what is known of a run; an end, once known, stands. */
export function noteRun(runs: readonly WorkflowRun[], run: WorkflowRun): WorkflowRun[] {
  const i = runs.findIndex(r => r.runId === run.runId)
  if (i < 0) return [...runs, run].slice(-100)
  const was = runs[i]!
  // A real end stands; a guessed one (stale) gives way to whatever the latest look says.
  const keepEnd = was.endedAt !== undefined && !was.stale
  const next: WorkflowRun = {
    runId: run.runId,
    name: was.name !== 'Workflow run' && was.name !== '' ? was.name : run.name,
    startedAt: Math.min(was.startedAt ?? Infinity, run.startedAt ?? Infinity),
    endedAt: keepEnd ? was.endedAt : run.endedAt,
    status: keepEnd ? was.status : run.status,
    lastAt: run.lastAt ?? was.lastAt,
    stale: keepEnd ? was.stale : run.stale,
  }
  if (!Number.isFinite(next.startedAt!)) delete next.startedAt
  for (const key of ['endedAt', 'status', 'lastAt', 'stale'] as const) if (next[key] === undefined) delete next[key]
  const out = [...runs]
  out[i] = next
  return out
}

/** Parts that are running past their high estimate and that nothing tracks: likely forgotten. */
export function overdue(schedule: Schedule, now: number): SchedulePart[] {
  return schedule.parts.filter(p => p.status === 'running' && !p.auto && !p.noEstimate && !followsAgents(p.track) && p.startedAt !== undefined && now - p.startedAt > p.estimateMax * MIN)
}

/** True when some part follows agents, so a journal scan is worth running (a finished part the mod made does not count). */
export const tracksAgents = (schedule: Schedule) =>
  schedule.parts.some(p => !p.pinned && followsAgents(p.track) && !(p.auto && (p.status === 'done' || p.status === 'failed')))

const keepNewest = (list: TrackedAgent[]) =>
  list.length <= MAX_AGENTS ? list : [...list].sort((a, b) => a.startedAt - b.startedAt).slice(-MAX_AGENTS)

/** Records an agent that started (a repeat of a known id changes nothing). */
export function startAgent(list: readonly TrackedAgent[], agent: TrackedAgent): TrackedAgent[] {
  if (list.some(a => a.id === agent.id)) return [...list]
  return keepNewest([...list, agent])
}

/** Records the end of an agent's run; an agent already ended or never seen is left. */
export function endAgent(list: readonly TrackedAgent[], id: string, status: 'done' | 'failed', endedAt: number): TrackedAgent[] {
  return list.map(a => (a.id === id && a.status === 'running' ? { ...a, status, endedAt } : a))
}

/**
 * Folds the journal scan into what was seen live. An agent is the same one by id, or by
 * run and label (in case the two ids are spelled apart). An end seen either way stands.
 */
export function mergeScan(list: readonly TrackedAgent[], scanned: readonly TrackedAgent[]): TrackedAgent[] {
  const out = [...list]
  for (const s of scanned) {
    const i = out.findIndex(a => a.id === s.id || (s.runId !== undefined && a.runId === s.runId && a.label === s.label))
    if (i < 0) {
      out.push(s)
      continue
    }
    const a = out[i]!
    const merged: TrackedAgent = { ...a, label: a.label || s.label, startedAt: Math.min(a.startedAt, s.startedAt) }
    if (s.runId !== undefined && merged.runId === undefined) merged.runId = s.runId
    if (a.status === 'running' && s.status !== 'running') {
      merged.status = s.status
      merged.endedAt = s.endedAt ?? a.endedAt
      // An end the journal had no time for is a guess, and stays one.
      if (s.isGuessed) merged.isGuessed = true
    }
    out[i] = merged
  }
  return keepNewest(out)
}

/** The desktop task list tool's arguments, as far as the plan needs them. */
export type PlanCall = {
  items?: Array<{ content?: unknown; status?: unknown }>
  advance?: boolean
  done?: number[]
  start?: number
  /** On a call that sets a list: first_task, new_task or continuation (a task ends where the next begins). */
  scope?: unknown
}

const isStepStatus = (v: unknown): v is PlanStep['status'] => v === 'pending' || v === 'in_progress' || v === 'completed'

/** Applies one update_plan call to the task list (the same reading agent-sprites uses). */
export function applyPlanCall(list: readonly PlanStep[], call: PlanCall): PlanStep[] {
  if (Array.isArray(call.items)) {
    return call.items.map(item => ({
      content: typeof item?.content === 'string' ? item.content : '',
      status: isStepStatus(item?.status) ? item.status : 'pending',
    }))
  }
  let next = [...list]
  if (Array.isArray(call.done)) {
    next = next.map((s, i) => (call.done!.includes(i + 1) ? { ...s, status: 'completed' } : s))
  }
  if (call.advance === true) {
    const current = next.findIndex(s => s.status === 'in_progress')
    next = next.map((s, i) => (i === current ? { ...s, status: 'completed' } : s))
    const following = next.findIndex((s, i) => i > current && s.status === 'pending')
    next = next.map((s, i) => (i === following ? { ...s, status: 'in_progress' } : s))
  }
  if (typeof call.start === 'number') {
    next = next.map((s, i) => (i === call.start! - 1 ? { ...s, status: 'in_progress' } : s))
  }
  return next
}

/**
 * Lists this session's workflow agents from their journals: started and result entries
 * by agent id and label, start and end times from each agent's transcript, and runs that
 * ended without an agent's result (a stopped run) counted as failed for that agent.
 *
 * The session's folder is found by its id when it is not under the starting folder's
 * name (a session that started in a scratch folder and moved to a project).
 *
 * argv: <cwd> <sessionId>. Prints {"agents": TrackedAgent[] (times may be null),
 * "runs": WorkflowRun-like rows with the run's name, start, end and status}.
 */
export const TRACK_PY = String.raw`
import datetime, json, os, re, sys

cwd, sid = sys.argv[1], sys.argv[2]
proj = os.path.join(os.path.expanduser('~/.claude/projects'), re.sub('[^A-Za-z0-9]', '-', cwd))
base = os.path.join(proj, sid)
if not os.path.isdir(base):
    import glob
    hits = sorted(glob.glob(os.path.join(os.path.expanduser('~/.claude/projects'), '*', sid)))
    if hits:
        base = hits[0]
runs_dir = os.path.join(base, 'subagents', 'workflows')
ended_dir = os.path.join(base, 'workflows')

def ms(ts):
    try:
        return int(datetime.datetime.fromisoformat(ts.replace('Z', '+00:00')).timestamp() * 1000)
    except Exception:
        return None

def stamp(raw):
    try:
        e = json.loads(raw)
    except Exception:
        return None
    t = e.get('timestamp') if isinstance(e, dict) else None
    return ms(t) if isinstance(t, str) else None

def first_ts(path):
    try:
        with open(path, 'rb') as f:
            for i, raw in enumerate(f):
                if i > 20:
                    break
                t = stamp(raw)
                if t is not None:
                    return t
    except OSError:
        pass
    return None

def last_ts(path):
    try:
        with open(path, 'rb') as f:
            f.seek(0, 2)
            size = f.tell()
            f.seek(max(0, size - 65536))
            lines = f.read().split(b'\n')
        for raw in reversed(lines):
            t = stamp(raw)
            if t is not None:
                return t
    except OSError:
        pass
    return None

def label_of(run_dir, aid):
    try:
        with open(os.path.join(run_dir, 'agent-' + aid + '.meta.json')) as f:
            return json.load(f).get('description') or ''
    except Exception:
        return ''

out = []
last_seen = {}
first_label = {}
if os.path.isdir(runs_dir):
    for run in sorted(os.listdir(runs_dir)):
        run_dir = os.path.join(runs_dir, run)
        journal = os.path.join(run_dir, 'journal.jsonl')
        if not os.path.isfile(journal):
            continue
        run_ended = os.path.isfile(os.path.join(ended_dir, run + '.json'))
        agents = {}
        try:
            f = open(journal, 'rb')
        except OSError:
            continue
        with f:
            for raw in f:
                try:
                    e = json.loads(raw)
                except Exception:
                    continue
                aid = e.get('agentId') if isinstance(e, dict) else None
                if not aid:
                    continue
                a = agents.setdefault(aid, {'label': e.get('label') or '', 'result': None})
                if not a['label'] and e.get('label'):
                    a['label'] = e['label']
                if e.get('type') == 'result':
                    a['result'] = 'ok' if e.get('result') is not None else 'none'
        run_last = None
        for aid, a in agents.items():
            transcript = os.path.join(run_dir, 'agent-' + aid + '.jsonl')
            if not run_ended:
                lt = last_ts(transcript)
                if lt is not None and (run_last is None or lt > run_last):
                    run_last = lt
            if a['result'] == 'ok':
                status = 'done'
            elif a['result'] == 'none' or run_ended:
                status = 'failed'
            else:
                status = 'running'
            rec = {'id': aid, 'label': a['label'] or label_of(run_dir, aid), 'runId': run, 'status': status, 'startedAt': first_ts(transcript)}
            if status != 'running':
                rec['endedAt'] = last_ts(transcript)
            out.append(rec)
        if not run_ended and run_last is not None:
            last_seen[run] = run_last
        labels = [a['label'] for a in agents.values() if a['label']]
        if labels:
            first_label[run] = labels[0]

def meta_of(script):
    name = re.search(r"\bname:\s*(['\"\x60])(.*?)\1", script or '')
    desc = re.search(r"\bdescription:\s*(['\"\x60])(.*?)\1", script or '')
    return (name.group(2) if name else ''), (desc.group(2) if desc else '')

runs = {}
scripts_dir = os.path.join(ended_dir, 'scripts')
script_names = sorted(os.listdir(scripts_dir)) if os.path.isdir(scripts_dir) else []
run_ids = set(os.listdir(runs_dir)) if os.path.isdir(runs_dir) else set()
if os.path.isdir(ended_dir):
    run_ids |= {f[:-5] for f in os.listdir(ended_dir) if f.startswith('wf_') and f.endswith('.json')}
for run in sorted(run_ids):
    row = {'runId': run, 'name': '', 'description': ''}
    end_file = os.path.join(ended_dir, run + '.json')
    if os.path.isfile(end_file):
        try:
            with open(end_file) as f:
                e = json.load(f)
            st = str(e.get('status') or '')
            row['status'] = 'done' if st == 'completed' else 'failed'
            row['endedAt'] = ms(e.get('timestamp') or '')
            try:
                row['startedAt'] = int(e.get('startTime'))
            except Exception:
                pass
            row['name'] = e.get('workflowName') or ''
            row['description'] = e.get('summary') or ''
        except Exception:
            pass
    if not row['description']:
        for fn in script_names:
            if fn.endswith('-' + run + '.js'):
                try:
                    with open(os.path.join(scripts_dir, fn), encoding='utf-8') as f:
                        n, d = meta_of(f.read(4000))
                    row['name'] = row['name'] or n
                    row['description'] = d
                    if 'startedAt' not in row:
                        row['startedAt'] = int(os.path.getmtime(os.path.join(scripts_dir, fn)) * 1000)
                except OSError:
                    pass
                break
    if not row['name'] and not row['description'] and run in first_label:
        row['name'] = first_label[run].split(':')[0]
    if 'status' not in row and run in last_seen:
        row['lastAt'] = last_seen[run]
    runs[run] = row
print(json.dumps({'agents': out, 'runs': list(runs.values())}))
`

/** Reads the scan's output (a bare agent list, or agents and runs); times it could not find become `now`, marked as guesses. */
export function parseScan(stdout: string, now: number): { agents: TrackedAgent[]; runs: WorkflowRun[] } | undefined {
  try {
    const parsed = JSON.parse(stdout) as unknown
    const isBoth = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    const rows = isBoth ? (parsed as { agents?: unknown }).agents : parsed
    if (!Array.isArray(rows)) return undefined
    const runs: WorkflowRun[] = []
    const runRows = isBoth ? (parsed as { runs?: unknown }).runs : undefined
    for (const r of (Array.isArray(runRows) ? runRows : []) as Array<Record<string, unknown>>) {
      if (typeof r.runId !== 'string') continue
      const run: WorkflowRun = { runId: r.runId, name: runName(typeof r.description === 'string' ? r.description : undefined, typeof r.name === 'string' ? r.name : undefined) }
      if (typeof r.startedAt === 'number') run.startedAt = r.startedAt
      if (r.status === 'done' || r.status === 'failed') {
        run.status = r.status
        run.endedAt = typeof r.endedAt === 'number' ? r.endedAt : now
      } else if (typeof r.lastAt === 'number') {
        run.lastAt = r.lastAt
        if (now - r.lastAt > STALE_MS) {
          // No end file and silent for 30 minutes: its session most likely stopped it.
          run.status = 'failed'
          run.endedAt = r.lastAt
          run.stale = true
        }
      }
      runs.push(run)
    }
    const out: TrackedAgent[] = []
    for (const r of rows as Array<Record<string, unknown>>) {
      if (typeof r.id !== 'string' || typeof r.label !== 'string') continue
      const status = r.status === 'done' || r.status === 'failed' ? r.status : 'running'
      const agent: TrackedAgent = { id: r.id, label: r.label, status, startedAt: typeof r.startedAt === 'number' ? r.startedAt : now }
      if (typeof r.runId === 'string') agent.runId = r.runId
      if (status !== 'running') agent.endedAt = typeof r.endedAt === 'number' ? r.endedAt : now
      // A time taken as `now` is a guess: such an agent's length never feeds an estimate.
      if (typeof r.startedAt !== 'number' || (status !== 'running' && typeof r.endedAt !== 'number')) agent.isGuessed = true
      out.push(agent)
    }
    return { agents: out, runs }
  } catch {
    return undefined
  }
}
