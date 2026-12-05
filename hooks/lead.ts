// The lead's own work, read from the session's transcript: the desktop task list (its
// update_plan and wrap_up calls) and background shell jobs (a Bash call run in the background,
// ended by its task notification or a TaskStop). Neither reaches a mod reliably through hooks
// in the desktop app, so a small scan reads the transcript every 15 seconds from where it stopped.
import type { AnswersStated, AnswersView, BackgroundTask, LeadHistory, ListRecord, PartEta, PlanStep, Schedule, SchedulePart, TaskRecord } from '../types'
import type { Completion } from './estimate'
import { estimateLead, predictAnswers, workIn } from './leadeta'
import type { LeadCtx } from './leadeta'
import { AUTO_KEEP_MS, applyPlanCall } from './track'
import type { PlanCall } from './track'

const MIN = 60_000
/** A background job with no end seen for this long is taken as gone (its session restarted). */
export const BG_STALE_MS = 12 * 60 * MIN
/** A job still running this long after the lead's turn ended is a server, not something the lead waits for: the turn's end is then a wait on the person. */
export const BG_HOLD_MS = 30 * MIN

/** True while a background job counts as work the lead is waiting on. */
export const isHolding = (j: BackgroundTask, log: LeadLog, now: number) =>
  j.status === 'running' && now - j.startedAt <= BG_STALE_MS && !(log.wait?.why === 'turn' && now - log.wait.from > BG_HOLD_MS)

export type LeadEvent =
  | { kind: 'plan'; call: PlanCall; at: number }
  /** A wrap_up: `ask` when it put a question, `blocked` when the work waits on the answer. */
  | { kind: 'wrap'; at: number; ask?: boolean; blocked?: boolean }
  | { kind: 'bg_start'; task: string; label: string; at: number }
  | { kind: 'bg_end'; task: string; status: string; at: number }
  /** A message the person typed that starts a turn; `idleFrom` is the entry before it (the lead was waiting from then). */
  | { kind: 'human'; at: number; idleFrom?: number }
  /** A message the person typed while a turn was running. */
  | { kind: 'queued'; at: number }
  /** The lead's turn ended; `stopped` when the person stopped it themselves (Esc). */
  | { kind: 'turn_end'; at: number; stopped?: boolean }
  /** A turn started without the person: a background job's notice, a helper's report, another session's message. */
  | { kind: 'woken'; at: number }
  /** A question tool waiting for the person, from its call to its answer. */
  | { kind: 'ask_start'; id: string; at: number }
  | { kind: 'ask_end'; id: string; at: number }

/** What a look carries to the next one: question tools still open, and the time of the last entry read. */
export type LeadCarry = { asks: Record<string, number>; last?: number; ended?: boolean }

export type LeadScan = { offset: number; events: LeadEvent[]; pending: Record<string, string>; carry: LeadCarry }

/** A stretch the lead was waiting on the person, [from, to]: not working time. */
export type Idle = [number, number]

/** Why the lead is waiting on the person right now. */
export type Wait = {
  from: number
  why: 'question' | 'answer' | 'turn'
  /** True when the person stopped the turn themselves (Esc). */
  isStopped?: boolean
  /** True when the turn that ended had set or moved the task list: only then is its end a red alert (see alert.ts). */
  isMidList?: boolean
}

/** The task under way, for the count of answers: from an update_plan with scope first_task or new_task to the next one. */
export type TaskLog = { start: number; scope?: string; lists: number; steps: number; needed: number; optional: number; answered: number }

/**
 * The lead's task list as the transcript says, with when the list was set, when it all ended,
 * and when its steps were completed. Beside it: the stretch of work the list belongs to (a list
 * replaced by another before it finished is the same chain), when the lead was waiting on the
 * person (closed waits in `idle`, the open one in `wait`), the task for the count of answers, and
 * what finished since the last look (`learned`, taken by the scan into the kept history).
 */
export type LeadLog = {
  steps: PlanStep[]
  setAt?: number
  doneAt?: number
  completions?: Completion[]
  /** Steps already completed in the call that set the list. */
  nDoneAtSet?: number
  /** When this chain's first list was set, and how many lists it has had (1 = never replaced). */
  chainStart?: number
  chainLists?: number
  /** The person's message that started the turn under way. */
  turnStart?: number
  idle?: Idle[]
  wait?: Wait
  /** Question tools still waiting for their answer, by tool call id, with when each was asked. */
  asks?: Record<string, number>
  task?: TaskLog
  /** True once the turn under way has set or moved the task list; the turn's end takes it onto the wait and clears it. */
  listMoved?: boolean
  /** True when the last wrap_up put a question, so the person's next message answers it. */
  isAsked?: boolean
  /** When the last wrap-up put a decision to the person that the work does not wait on; unset once they write, or the lead takes up its list again. */
  askedAt?: number
  /** True when the last turn ended with steps left: the pane shows that as a wait on the person, so their next message answers it. */
  endedOpen?: boolean
  /** True once a wrap_up was seen: where there is none (the terminal), every message that starts a turn may be an answer. */
  hasWrap?: boolean
  /** Answers the person has given in this session (to a question tool, or after a wrap-up that asked). */
  answered?: number
  learned?: { lists: ListRecord[]; tasks: TaskRecord[] }
  /** The set time of the list already learned as finished: marked again later, it is not learned a second time. */
  learnedFor?: number
}

/** The most closed waits a log keeps (the oldest fall off; they are long over). */
export const MAX_IDLE = 200

const countDone = (steps: readonly PlanStep[]) => steps.filter(s => s.status === 'completed').length

/**
 * Reads the main transcript from a byte offset (whole lines only) and prints the events after it.
 *
 * argv: <cwd> <sessionId> <offset> <pending JSON: Bash tool_use ids whose result is not read yet>
 * <carry JSON: {"asks": question-tool ids still waiting for an answer, "last": the time of the
 * last entry read, "ended": true from a turn's end until the lead is seen at work again}>.
 * Prints {"offset", "events", "pending", "carry"}.
 *
 * Besides the task list and the background jobs it reports when the lead was waiting on the
 * person, which is not working time: a message the person typed that starts a turn (with the
 * time of the entry before it, so the gap can be left out), a turn ending, and a question tool
 * (AskUserQuestion, ExitPlanMode, a session offer) from its call to its answer. A wrap_up says
 * whether it asked something and whether the work is blocked on the answer.
 *
 * A notification counts only as the queue's own record (type queue-operation), so text that
 * merely quotes one cannot end a job. The request records (type api-request...) are skipped
 * unread: they are most of the file and hold no events.
 */
export const LEAD_PY = String.raw`
import datetime, glob, json, os, re, sys

cwd, sid, offset = sys.argv[1], sys.argv[2], int(sys.argv[3])
pending = json.loads(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4] else {}
carry = json.loads(sys.argv[5]) if len(sys.argv) > 5 and sys.argv[5] else {}
asks = carry.get('asks') if isinstance(carry, dict) and isinstance(carry.get('asks'), dict) else {}
last = carry.get('last') if isinstance(carry, dict) and isinstance(carry.get('last'), (int, float)) else None
# True from a turn's end until the lead is seen at work again: its first entry after that, with no
# message from the person in between, means something else woke it.
ended = bool(carry.get('ended')) if isinstance(carry, dict) else False
root = os.path.expanduser('~/.claude/projects')
path = os.path.join(root, re.sub('[^A-Za-z0-9]', '-', cwd), sid + '.jsonl')
if not os.path.isfile(path):
    hits = sorted(glob.glob(os.path.join(root, '*', sid + '.jsonl')))
    path = hits[0] if hits else ''

def ms(ts):
    try:
        return int(datetime.datetime.fromisoformat(ts.replace('Z', '+00:00')).timestamp() * 1000)
    except Exception:
        return None

WAITS = ('AskUserQuestion', 'ExitPlanMode')
events = []
new_offset = offset
if path:
    size = os.path.getsize(path)
    if offset > size:
        offset = 0
        asks, last, ended = {}, None, False
    with open(path, 'rb') as f:
        f.seek(offset)
        data = f.read()
    end = data.rfind(b'\n') + 1
    new_offset = offset + end
    for raw in data[:end].split(b'\n'):
        if not raw.strip() or raw.startswith(b'{"type":"api-request'):
            continue
        try:
            e = json.loads(raw)
        except Exception:
            continue
        if not isinstance(e, dict) or e.get('isSidechain'):
            continue
        at = ms(e.get('timestamp') or '')
        t = e.get('type')
        before = last
        if t == 'assistant':
            if ended:
                events.append({'kind': 'woken', 'at': at})
                ended = False
            for b in (e.get('message') or {}).get('content') or []:
                if not isinstance(b, dict) or b.get('type') != 'tool_use':
                    continue
                name, inp = b.get('name'), b.get('input') or {}
                if name == 'mcp__ccd_turn__update_plan':
                    events.append({'kind': 'plan', 'call': inp, 'at': at})
                elif name == 'mcp__ccd_turn__wrap_up':
                    events.append({'kind': 'wrap', 'at': at, 'ask': bool(inp.get('ask')), 'blocked': bool(inp.get('blocked'))})
                elif name == 'Bash':
                    # A leading tab marks a call not asked to run in the background: the app may still move it there.
                    pending[b.get('id') or ''] = ('' if inp.get('run_in_background') else '\t') + str(inp.get('description') or inp.get('command') or 'a shell job')[:100]
                elif name == 'TaskStop' and (inp.get('task_id') or inp.get('shell_id')):
                    events.append({'kind': 'bg_end', 'task': inp.get('task_id') or inp.get('shell_id'), 'status': 'stopped', 'at': at})
                elif name in WAITS or (name == 'mcp__ccd_session__start_session' and inp.get('initiation') == 'offer'):
                    asks[b.get('id') or ''] = 1
                    events.append({'kind': 'ask_start', 'id': b.get('id') or '', 'at': at})
        elif t == 'user':
            content = (e.get('message') or {}).get('content')
            is_result = False
            text = content if isinstance(content, str) else ''.join(b.get('text') or '' for b in content if isinstance(b, dict) and b.get('type') == 'text') if isinstance(content, list) else ''
            is_stop = text.startswith('[Request interrupted')
            if isinstance(content, list):
                for b in content:
                    if not isinstance(b, dict) or b.get('type') != 'tool_result':
                        continue
                    is_result = True
                    if b.get('tool_use_id') in pending:
                        label = pending.pop(b['tool_use_id'])
                        if label.startswith('\t'):
                            # Moved to the background by the app (a message arrived, or its time ran out): only the result's own first words say so, never output that quotes them.
                            c = b.get('content')
                            shown = c if isinstance(c, str) else ''.join(x.get('text') or '' for x in c if isinstance(x, dict)) if isinstance(c, list) else ''
                            m = re.match(r'Command [^\n]{0,80}?moved to the background \(ID: (\w+)\)', shown)
                        else:
                            m = re.search(r'in background with ID: (\w+)', json.dumps(b.get('content')))
                        if m:
                            events.append({'kind': 'bg_start', 'task': m.group(1), 'label': label.lstrip('\t'), 'at': at})
                    if b.get('tool_use_id') in asks:
                        asks.pop(b['tool_use_id'])
                        events.append({'kind': 'ask_end', 'id': b['tool_use_id'], 'at': at})
            kind = e['origin'].get('kind') if isinstance(e.get('origin'), dict) else None
            if is_result:
                pass
            elif is_stop:
                events.append({'kind': 'turn_end', 'at': at, 'stopped': True})
                ended = True
            elif kind == 'human' and not e.get('isMeta') and not text.lstrip().startswith(('<command-name>', '<local-command-')):
                events.append({'kind': 'human', 'at': at, 'idleFrom': before})
                ended = False
            elif e.get('turnPosition') is not None and e.get('turnOrigin') != 'human' and not e.get('isCompactSummary'):
                events.append({'kind': 'woken', 'at': at})
                ended = False
            else:
                continue
        elif t == 'attachment':
            a = e.get('attachment') or {}
            if not (isinstance(a, dict) and a.get('type') == 'queued_command' and a.get('humanTurn')):
                continue
            events.append({'kind': 'queued', 'at': at})
        elif t == 'system':
            if e.get('subtype') != 'stop_hook_summary':
                continue
            events.append({'kind': 'turn_end', 'at': at})
            ended = True
        elif t == 'queue-operation' and isinstance(e.get('content'), str):
            for m in re.finditer(r'<task-id>(\w+)</task-id>.*?<status>(\w+)</status>', e['content'], re.S):
                events.append({'kind': 'bg_end', 'task': m.group(1), 'status': m.group(2), 'at': at})
            continue
        else:
            continue
        if at is not None and (last is None or at > last):
            last = at
print(json.dumps({'offset': new_offset, 'events': events, 'pending': pending, 'carry': {'asks': asks, 'last': last, 'ended': ended}}))
`

/** Reads the scan's output; events with no time take `now`. */
export function parseLead(stdout: string, now: number): LeadScan | undefined {
  try {
    const r = JSON.parse(stdout) as { offset?: unknown; events?: unknown; pending?: unknown; carry?: unknown }
    if (typeof r.offset !== 'number' || !Array.isArray(r.events)) return undefined
    const events = (r.events as Array<Record<string, unknown>>).flatMap((e): LeadEvent[] => {
      const at = typeof e.at === 'number' ? e.at : now
      if (e.kind === 'plan' && typeof e.call === 'object' && e.call !== null) return [{ kind: 'plan', call: e.call as PlanCall, at }]
      if (e.kind === 'wrap') return [{ kind: 'wrap', at, ask: e.ask === true, blocked: e.blocked === true }]
      if (e.kind === 'human') return [typeof e.idleFrom === 'number' ? { kind: 'human', at, idleFrom: e.idleFrom } : { kind: 'human', at }]
      if (e.kind === 'turn_end') return [e.stopped === true ? { kind: 'turn_end', at, stopped: true } : { kind: 'turn_end', at }]
      if (e.kind === 'queued' || e.kind === 'woken') return [{ kind: e.kind, at }]
      if ((e.kind === 'ask_start' || e.kind === 'ask_end') && typeof e.id === 'string') return [{ kind: e.kind, id: e.id, at }]
      if (e.kind === 'bg_start' && typeof e.task === 'string') return [{ kind: 'bg_start', task: e.task, label: String(e.label ?? ''), at }]
      if (e.kind === 'bg_end' && typeof e.task === 'string') return [{ kind: 'bg_end', task: e.task, status: String(e.status ?? ''), at }]
      return []
    })
    const pending = typeof r.pending === 'object' && r.pending !== null ? (r.pending as Record<string, string>) : {}
    const given = typeof r.carry === 'object' && r.carry !== null ? (r.carry as { asks?: unknown; last?: unknown; ended?: unknown }) : {}
    const carry: LeadCarry = { asks: typeof given.asks === 'object' && given.asks !== null ? (given.asks as Record<string, number>) : {} }
    if (typeof given.last === 'number') carry.last = given.last
    if (given.ended === true) carry.ended = true
    return { offset: r.offset, events, pending, carry }
  } catch {
    return undefined
  }
}

/** The waits with one more, [from, to], merged into the last when they touch; an empty or backward one changes nothing. */
export function withIdle(idle: readonly Idle[], from: number, to: number): Idle[] {
  if (!(to > from)) return [...idle]
  const out: Idle[] = []
  for (const [a, b] of [...idle, [from, to] as Idle].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out.slice(-MAX_IDLE)
}

/**
 * Working milliseconds between two times: the span less the waits inside it. An open wait
 * (the lead is waiting right now) counts as a wait up to `to`.
 */
export function workBetween(idle: readonly Idle[], from: number, to: number, wait?: Wait): number {
  if (!(to > from)) return 0
  let lost = 0
  const all: Idle[] = wait && wait.from < to ? [...idle, [wait.from, to]] : [...idle]
  let covered = from
  for (const [a, b] of all.sort((x, y) => x[0] - y[0])) {
    const lo = Math.max(a, covered)
    const hi = Math.min(b, to)
    if (hi > lo) {
      lost += hi - lo
      covered = hi
    }
  }
  return Math.max(0, to - from - lost)
}

/** The list under way as the history keeps it, ended at `at` (replaced by a new list, or finished). */
function listRecord(log: LeadLog, sid: string, at: number, isReplaced: boolean): ListRecord | undefined {
  if (log.setAt === undefined || log.steps.length === 0) return undefined
  const idle = log.idle ?? []
  const stepWork: number[] = []
  let from = log.setAt
  for (const c of log.completions ?? []) {
    if (c.at > at || c.n <= 0) continue
    const each = workBetween(idle, from, c.at) / c.n
    for (let i = 0; i < c.n; i++) stepWork.push(Math.round(each))
    from = Math.max(from, c.at)
  }
  return {
    id: `${sid}:${log.setAt}`,
    sid,
    setAt: log.setAt,
    at,
    n: log.steps.length,
    nDoneAtSet: log.nDoneAtSet ?? 0,
    stepWork,
    totalWork: Math.round(workBetween(idle, log.setAt, at)),
    isReplaced,
    curWorkAtEnd: Math.round(workBetween(idle, from, at)),
  }
}

const taskRecord = (task: TaskLog, sid: string, at: number): TaskRecord => {
  const r: TaskRecord = { id: `${sid}:${task.start}`, sid, at, lists: task.lists, steps: task.steps, needed: task.needed, optional: task.optional }
  if (task.scope !== undefined) r.scope = task.scope
  return r
}

const isOpen = (log: LeadLog) => log.setAt !== undefined && log.steps.length > 0 && log.doneAt === undefined

/**
 * Folds the transcript's events into the task list, the waits, the task and the background jobs.
 * `sid` names the session in the records of what finished (a list ending, a task ending), which
 * gather in `learned` until the scan takes them.
 */
export function foldLead(log: LeadLog, bg: readonly BackgroundTask[], events: readonly LeadEvent[], sid = ''): { log: LeadLog; bg: BackgroundTask[] } {
  let next: LeadLog = { ...log, steps: [...log.steps] }
  const jobs = [...bg]
  const lists = [...(log.learned?.lists ?? [])]
  const tasks = [...(log.learned?.tasks ?? [])]
  // A task's record is kept at each wrap-up and replaced by the next look at the same task, so a session's last task is learned too.
  const keep = (r: TaskRecord) => {
    const i = tasks.findIndex(x => x.id === r.id)
    if (i >= 0) tasks[i] = r
    else tasks.push(r)
  }
  const learn = (r: ListRecord | undefined) => {
    if (r && !lists.some(x => x.id === r.id)) lists.push(r)
  }
  for (const e of events) {
    // At work again with no message from the person: the turn's end is no longer theirs to answer.
    if ((e.kind === 'plan' || e.kind === 'wrap' || e.kind === 'woken') && next.endedOpen) next = { ...next, endedOpen: false }
    // The lead touching its task list is the lead at work: a wait that no message from the person
    // ended (the turn was woken by a background job or another session) is over, and was not a
    // wait on the person. A question tool's wait ends only with its answer.
    // A wait on an answer the work is blocked on (a blocked wrap-up) outlasts a turn something else started: it ends with the
    // person's message, the list taken up again, or the next wrap-up. One blocked wrap-up after another is one wait.
    const heldFrom = e.kind === 'wrap' && next.wait?.why === 'answer' ? next.wait.from : undefined
    if ((e.kind === 'plan' || e.kind === 'wrap' || e.kind === 'woken') && next.wait && (next.wait.why === 'turn' || (next.wait.why === 'answer' && e.kind !== 'woken'))) {
      next = { ...next }
      delete next.wait
    }
    if (e.kind === 'plan') {
      // The lead taking up its task list again has moved on from a decision it put at the last turn's end.
      if (next.askedAt !== undefined) {
        next = { ...next }
        delete next.askedAt
      }
      const isNew = Array.isArray(e.call.items)
      if (isNew) {
        const scope = e.call.scope === 'first_task' || e.call.scope === 'new_task' || e.call.scope === 'continuation' ? e.call.scope : undefined
        let task = next.task
        if (!task || scope === 'first_task' || scope === 'new_task') {
          if (task) keep(taskRecord(task, sid, e.at))
          task = { start: e.at, lists: 0, steps: 0, needed: 0, optional: 0, answered: 0 }
          if (scope !== undefined) task.scope = scope
        }
        // A list still under way is replaced: the same stretch of work goes on under the new one.
        const wasOpen = isOpen(next)
        if (wasOpen && next.learnedFor !== next.setAt) learn(listRecord(next, sid, e.at, true))
        const steps = applyPlanCall([], e.call)
        const isDone = steps.length > 0 && steps.every(s => s.status === 'completed')
        next = {
          ...next,
          steps,
          setAt: e.at,
          doneAt: isDone ? e.at : undefined,
          completions: [],
          nDoneAtSet: countDone(steps),
          chainStart: wasOpen ? next.chainStart ?? e.at : e.at,
          chainLists: wasOpen ? (next.chainLists ?? 1) + 1 : 1,
          task: { ...task, lists: task.lists + 1, steps: task.steps + steps.length },
        }
        if (isDone) {
          learn(listRecord(next, sid, e.at, false))
          next = { ...next, learnedFor: next.setAt }
        }
      } else {
        const wasOpen = isOpen(next)
        const steps = applyPlanCall(next.steps, e.call)
        // Steps this call completed, timed for the list's own pace.
        const gained = countDone(steps) - countDone(next.steps)
        const kept = next.completions ?? []
        const isDone = steps.length > 0 && steps.every(s => s.status === 'completed')
        next = { ...next, steps, setAt: next.setAt ?? e.at, doneAt: isDone ? next.doneAt ?? e.at : undefined, completions: gained > 0 ? [...kept, { at: e.at, n: gained }] : kept }
        if (wasOpen && isDone && next.learnedFor !== next.setAt) {
          learn(listRecord(next, sid, e.at, false))
          next = { ...next, learnedFor: next.setAt }
        }
      }
      next = { ...next, listMoved: true }
    } else if (e.kind === 'wrap') {
      if (next.task) {
        const task = { ...next.task }
        if (e.blocked) task.needed += 1
        else if (e.ask) task.optional += 1
        next = { ...next, task }
        keep(taskRecord(task, sid, e.at))
      }
      if (isOpen(next) && next.learnedFor !== next.setAt) {
        learn(listRecord(next, sid, e.at, false))
        next = { ...next, learnedFor: next.setAt }
      }
      if (next.steps.length > 0) next = { ...next, steps: next.steps.map(s => ({ ...s, status: 'completed' as const })), doneAt: next.doneAt ?? e.at }
      next = { ...next, isAsked: e.ask === true || e.blocked === true, hasWrap: true }
      // A decision put to the person at the turn's end, the work not waiting on it: theirs to make all the same (see alert.ts).
      // One asking wrap-up after another with no word from the person between (a job woke the lead, which asks again) is one decision.
      if (e.ask === true && e.blocked !== true) next = { ...next, askedAt: next.askedAt ?? e.at }
      else delete next.askedAt
      // The work waits on the person's answer from here.
      if (e.blocked) next = { ...next, wait: { from: heldFrom ?? e.at, why: 'answer' } }
    } else if (e.kind === 'human') {
      const from = e.idleFrom ?? next.wait?.from
      const hadTurn = next.turnStart !== undefined
      next = { ...next, turnStart: e.at, idle: from !== undefined ? withIdle(next.idle ?? [], from, e.at) : next.idle ?? [] }
      // An answer: the turn before ended on a question (or, with no wrap-ups at all, any message after the first).
      if (next.isAsked || next.endedOpen || (!next.hasWrap && hadTurn)) {
        next = { ...next, answered: (next.answered ?? 0) + 1 }
        if (next.task) next = { ...next, task: { ...next.task, answered: next.task.answered + 1 } }
      }
      next = { ...next, isAsked: false, endedOpen: false }
      delete next.askedAt
      delete next.wait
    } else if (e.kind === 'turn_end') {
      if (!next.wait) next = { ...next, wait: { from: e.at, why: 'turn', ...(e.stopped ? { isStopped: true } : {}), ...(next.listMoved ? { isMidList: true } : {}) } }
      // A turn that ends with steps left is shown as a wait on the person, so their next message answers it.
      next = { ...next, endedOpen: isOpen(next), listMoved: false }
    } else if (e.kind === 'ask_start') {
      next = { ...next, asks: { ...(next.asks ?? {}), [e.id]: e.at }, wait: { from: e.at, why: 'question' } }
      if (next.task) next = { ...next, task: { ...next.task, needed: next.task.needed + 1 } }
    } else if (e.kind === 'ask_end') {
      const asks = { ...(next.asks ?? {}) }
      const from = asks[e.id]
      delete asks[e.id]
      next = { ...next, asks, idle: from !== undefined ? withIdle(next.idle ?? [], from, e.at) : next.idle ?? [] }
      if (from !== undefined) {
        next = { ...next, answered: (next.answered ?? 0) + 1 }
        if (next.task) next = { ...next, task: { ...next.task, answered: next.task.answered + 1 } }
      }
      if (Object.keys(asks).length === 0) delete next.wait
    } else if (e.kind === 'queued' || e.kind === 'woken') {
      // A message typed while the lead works is no wait and no answer to a question put at a turn's end.
      // But it is the person's word on a blocked wrap-up still waiting while a turn something else started runs.
      if (e.kind === 'queued' && next.wait?.why === 'answer') {
        next = { ...next }
        delete next.wait
      }
      // Their word typed into a running turn is their word on a decision still open, too.
      if (e.kind === 'queued' && next.askedAt !== undefined) {
        next = { ...next }
        delete next.askedAt
      }
    } else if (e.kind === 'bg_start') {
      if (!jobs.some(j => j.id === e.task)) jobs.push({ id: e.task, label: e.label, status: 'running', startedAt: e.at })
    } else {
      const i = jobs.findIndex(j => j.id === e.task)
      if (i >= 0 && jobs[i]!.status === 'running') {
        // A job the lead stopped (or that was killed) ended on purpose: only a real failure reads as failed.
        const ok = e.status === 'completed' || e.status === 'stopped' || e.status === 'killed'
        jobs[i] = { ...jobs[i]!, status: ok ? 'done' : 'failed', endedAt: e.at, how: e.status }
      }
    }
  }
  if (lists.length > 0 || tasks.length > 0) next = { ...next, learned: { lists, tasks } }
  return { log: next, bg: jobs.slice(-200) }
}

/**
 * Lists the newest session transcripts of every project, newest first, for the one-time look
 * back that fills the lead's history (see seedLeadHistory in scans.ts).
 *
 * argv: <session id to leave out> <how many>. Prints a JSON list of session ids.
 */
export const SESSIONS_PY = String.raw`
import glob, json, os, sys

skip = sys.argv[1] if len(sys.argv) > 1 else ''
limit = int(sys.argv[2]) if len(sys.argv) > 2 else 60
rows = []
for p in glob.glob(os.path.join(os.path.expanduser('~/.claude/projects'), '*', '*.jsonl')):
    sid = os.path.basename(p)[:-6]
    if sid == skip:
        continue
    try:
        rows.append((os.path.getmtime(p), sid))
    except OSError:
        pass
rows.sort(reverse=True)
print(json.dumps([sid for _, sid in rows[:limit]]))
`

/**
 * What one whole past session teaches: its finished lists and its tasks, the last task closed
 * at the session's last event (nothing more came of it). For the one-time look back only: the
 * session under way is learned from as it goes.
 */
export function learnSession(events: readonly LeadEvent[], sid: string, now = Infinity): LeadHistory {
  const { log } = foldLead({ steps: [] }, [], events, sid)
  const lists = [...(log.learned?.lists ?? [])]
  const tasks = [...(log.learned?.tasks ?? [])]
  const last = events.reduce((m, e) => Math.max(m, e.at), 0)
  // A session with an event in the last hour may still be under way: its last task is not closed here.
  if (log.task && last > 0 && now - last > 60 * MIN) {
    const r = taskRecord(log.task, sid, last)
    const i = tasks.findIndex(x => x.id === r.id)
    if (i >= 0) tasks[i] = r
    else tasks.push(r)
  }
  return { lists, tasks }
}

const same = (a: SchedulePart | undefined, b: SchedulePart) => a !== undefined && JSON.stringify(a) === JSON.stringify(b)

/** Minutes, to the second. */
const minutes = (ms: number) => Math.max(0, Math.round(ms / 1000) / 60)

/**
 * What the lead's part needs beside the log: the kept history, the session (to tell its own
 * lists from others'), and whether agents or background jobs are still working (a turn that
 * ended while they run is waiting on them, not on the person).
 */
export type LeadView = { history?: LeadHistory; sid?: string; isBusy?: boolean }

/**
 * The wait that counts as waiting on the person right now, if any: a question tool that is open,
 * a wrap-up that said the work is blocked on an answer, or a turn that ended with steps left
 * while nothing works in the background. A turn that ended with the list done is just the end.
 */
export function waitOn(log: LeadLog, isBusy = false): Wait | undefined {
  const w = log.wait
  if (!w) return undefined
  if (w.why === 'turn' && (isBusy || !isOpen(log))) return undefined
  return w
}

/** The estimator's view of the log at `now` (see leadeta.ts); undefined with no list. */
export function ctxOf(log: LeadLog, now: number, view: LeadView = {}): LeadCtx | undefined {
  if (log.setAt === undefined || log.steps.length === 0) return undefined
  const wait = waitOn(log, view.isBusy)
  const setAt = log.setAt
  const idle = wait && wait.from < now ? withIdle(log.idle ?? [], wait.from, now) : log.idle ?? []
  const c: LeadCtx = {
    now,
    sid: view.sid ?? '',
    setAt,
    steps: log.steps,
    completions: (log.completions ?? []).filter(k => k.at <= now),
    nDoneAtSet: log.nDoneAtSet ?? 0,
    chainStart: log.chainStart ?? setAt,
    chainLists: log.chainLists ?? 1,
    turnStart: log.turnStart ?? 0,
    idle,
    // Only what had ended when this list was set: a list never rests on itself or on what came after.
    history: (view.history?.lists ?? []).filter(h => h.at <= setAt),
    // Not the task under way itself, which is kept as it goes.
    taskHistory: (view.history?.tasks ?? []).filter(h => h.at <= setAt && !(log.task && h.id.endsWith(`:${log.task.start}`))),
  }
  if (log.task) c.task = log.task
  return c
}

/**
 * The schedule with the lead's part ("lead", first in the list: the task list's current step,
 * step i of n) and a part per background job ("bg-<id>"), or undefined when nothing changes.
 * The lead's part says how much WORKING time is left (see leadeta.ts) and, while the work waits
 * on the person, that it is waiting: its clock stands still until the answer comes.
 * Jobs that ended more than AUTO_KEEP_MS ago get no part; one with no end seen for
 * BG_STALE_MS is taken as gone. `keepStamp` leaves the schedule's own time as it was (a tick
 * that only moves the estimate is not an update of the schedule).
 */
export function withLeadParts(schedule: Schedule, log: LeadLog, bg: readonly BackgroundTask[], now: number, view: LeadView = {}, keepStamp = false): Schedule | undefined {
  let parts = [...schedule.parts]
  let changed = false
  /** Working minutes on the list so far, set while the lead's part waits on the person. */
  let heldWork: number | undefined
  const put = (part: SchedulePart, first: boolean) => {
    const i = parts.findIndex(p => p.id === part.id)
    const old = i >= 0 ? parts[i] : undefined
    if (old?.pinned) return
    // The lead's later edits to name, estimate or detail stand.
    const merged: SchedulePart = { ...part }
    if (old) {
      if (!old.name.startsWith('Lead: ') && !old.name.startsWith('Background: ')) merged.name = old.name
      if (old.detail !== undefined) merged.detail = old.detail
      if (old.isEstimateSet) {
        merged.estimateMin = old.estimateMin
        merged.estimateMax = old.estimateMax
        merged.isEstimateSet = true
        delete merged.eta
        // Waiting on the person: what is left of the lead's own estimate is still left, counted from the answer.
        if (part.id === 'lead' && heldWork !== undefined) {
          const lo = Math.max(0, old.estimateMin - heldWork)
          const hi = Math.max(lo, old.estimateMax - heldWork)
          merged.eta = { basis: "Claude's own estimate, less the working time so far", leftMin: lo, leftMid: (lo + hi) / 2, leftMax: hi, workedFrac: heldWork / Math.max(1 / 60, (old.estimateMin + old.estimateMax) / 2) }
        }
      }
    }
    if (same(old, merged)) return
    changed = true
    if (i >= 0) parts[i] = merged
    else if (first) parts = [merged, ...parts]
    else parts.push(merged)
  }

  const steps = log.steps
  if (steps.length > 0 && log.setAt !== undefined) {
    const n = steps.length
    const done = steps.filter(s => s.status === 'completed').length
    const cur = steps.findIndex(s => s.status === 'in_progress')
    const at = cur >= 0 ? cur : steps.findIndex(s => s.status === 'pending')
    const isDone = done === n
    const isBusy = view.isBusy === true || bg.some(j => isHolding(j, log, now))
    const wait = waitOn(log, isBusy)
    const finishedLongAgo = isDone && !wait && now - (log.doneAt ?? now) > AUTO_KEEP_MS
    if (!finishedLongAgo) {
      const step = steps[at >= 0 ? at : n - 1]!
      const part: SchedulePart = {
        id: 'lead',
        name: `Lead: ${step.content}`.slice(0, 90),
        status: isDone ? 'done' : 'running',
        estimateMin: 0,
        estimateMax: 0,
        after: [],
        startedAt: log.setAt,
        progress: isDone ? `all ${n} steps done` : `step ${(at >= 0 ? at : n - 1) + 1} of ${n}, ${done} done`,
        progressFrac: done / n,
        auto: true,
      }
      const c = isDone ? undefined : ctxOf(log, now, { ...view, isBusy })
      if (isDone && wait) {
        // The list is checked off but the work is not over: it goes on when the person answers.
        part.status = 'blocked'
        part.name = 'Lead: waiting on your answer'
        part.waitingOn = 'your answer'
        part.blockedAt = wait.from
        part.progress = `all ${n} steps done · the work goes on when you answer`
      } else if (isDone) part.finishedAt = log.doneAt ?? now
      else if (c) {
        const e = estimateLead(c)
        const elapsed = Math.max(0, now - log.setAt)
        const worked = workIn(c, log.setAt, now)
        const eta: PartEta = { basis: e.basis, leftMin: minutes(e.lo), leftMid: minutes(e.mid), leftMax: minutes(e.hi), workedFrac: worked / Math.max(1, worked + e.mid) }
        if (wait) {
          // Waiting on the person: the clock stands still, and what is left is still left.
          part.status = 'blocked'
          part.waitingOn = wait.why === 'question' ? 'your answer' : 'you'
          part.blockedAt = wait.from
          part.progress = `${part.progress} · ${wait.why === 'question' ? 'a question is open' : 'the turn ended with steps left'}`
          part.estimateMin = minutes(e.lo)
          part.estimateMax = Math.max(part.estimateMin, minutes(e.hi))
          heldWork = minutes(worked)
        } else {
          // A running part's estimate counts from its start, so the time gone by is added to what is left.
          part.estimateMin = minutes(elapsed + e.lo)
          part.estimateMax = Math.max(part.estimateMin, minutes(elapsed + e.hi))
          eta.midMin = minutes(elapsed + e.mid)
        }
        part.eta = eta
      }
      put(part, true)
    } else {
      // The list ended long ago, so it gets no part; one still on the pane from before (waiting, or running) leaves with it.
      const stale = parts.findIndex(p => p.id === 'lead' && p.auto === true && !p.pinned && p.status !== 'done' && p.status !== 'failed')
      if (stale >= 0) {
        parts.splice(stale, 1)
        changed = true
      }
    }
  }

  for (const j of bg) {
    const stale = j.status === 'running' && now - j.startedAt > BG_STALE_MS
    const endedAt = stale ? j.startedAt + BG_STALE_MS : j.endedAt
    if (endedAt !== undefined && now - endedAt > AUTO_KEEP_MS) continue
    const status = stale ? 'failed' : j.status
    const part: SchedulePart = {
      id: `bg-${j.id}`,
      name: `Background: ${j.label}`.slice(0, 90),
      status,
      estimateMin: 5,
      estimateMax: 60,
      after: [],
      startedAt: j.startedAt,
      progress: status === 'running' ? 'running or waiting in the background' : stale ? 'no end seen in 12 hours' : j.how === 'completed' ? 'finished' : `ended: ${j.how ?? 'failed'}`,
      progressFrac: status === 'running' ? 0 : 1,
      auto: true,
    }
    if (status !== 'running') part.finishedAt = endedAt ?? now
    // Nothing says how long a shell job runs: no time is shown for it, only how long it has run (the 5 to 60 minutes are never drawn).
    else part.eta = { basis: 'no estimate yet', isUnknown: true }
    // Still up long after the lead's turn ended (see isHolding): a server, not work toward the finish.
    if (status === 'running' && !isHolding(j, log, now)) {
      part.isLeftUp = true
      part.progress = 'still up since the turn ended, so likely a server'
    }
    put(part, false)
  }
  return changed ? { ...schedule, parts, updatedAt: keepStamp ? schedule.updatedAt : now } : undefined
}

/**
 * The count of answers for the pane: how many more the person is likely to have to give in the
 * task under way, and how many they have given. The lead's own count (given through
 * update_schedule) stands while it is for this task, counted down as answers arrive; otherwise
 * the estimate from earlier tasks. Null with no task.
 */
export function answersView(log: LeadLog, now: number, stated: AnswersStated | null, view: LeadView = {}): AnswersView | null {
  const task = log.task
  const isBusy = view.isBusy === true
  const isWaiting = waitOn(log, isBusy) !== undefined
  // The lead's count stands for the task it was given in (a task that started later is another one).
  if (stated && (!task || task.start <= stated.at)) {
    const given = Math.max(0, (log.answered ?? 0) - stated.answeredThen)
    // Waiting on the person right now is at least one more answer, whatever the count said.
    const left = Math.round(stated.n) - given
    return { more: Math.max(isWaiting ? 1 : 0, left), soFar: task ? task.answered : given, source: 'lead', basis: isWaiting && left < 1 ? 'Claude counted none, but it is waiting on you now' : "Claude's own count", isWaiting }
  }
  if (!task) return null
  const c = ctxOf(log, now, view)
  if (!c) return null
  const guess = predictAnswers(c)
  return { more: Math.max(isWaiting ? 1 : 0, Math.round(guess.more)), soFar: task.answered, source: 'history', basis: guess.basis, isWaiting }
}

const isLeadPart = (part: SchedulePart) => part.auto === true && (part.id === 'lead' || part.id.startsWith('bg-'))

/** The schedule without the parts read from a transcript, for when the session moves on to another; undefined when there are none. */
export function withoutLeadParts(schedule: Schedule, now: number): Schedule | undefined {
  const parts = schedule.parts.filter(p => !isLeadPart(p))
  return parts.length === schedule.parts.length ? undefined : { ...schedule, parts, updatedAt: now }
}
