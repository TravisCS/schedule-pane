// The timers and the host scans. Each scan is a small python3 script (tokens used, the token
// log, the workflow journals, the lead's transcript) with a busy flag, so runs never overlap
// and a failed run leaves the last good answer in place.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Activity, Alert, AnswersView, BackgroundTask, LeadHistory } from '../types'
import { ALERT_KEY, ALERT_SOUND_KEY, FRESH_MS, NOTIFY_DELAY_MS, NOTIFY_KEY, SOUND_ASSET, alertFor, alertWords, permissionAlert, sameAlert } from './alert'
import { learnFinished, learnLead, reconcileList, syncTracked } from './follow'
import { LEAD_PY, SESSIONS_PY, answersView, foldLead, isHolding, learnSession, parseLead, withIdle, withLeadParts, withoutLeadParts } from './lead'
import type { LeadCarry, LeadLog } from './lead'
import { LEAD_HISTORY_KEY, mergeLeadHistory, readLeadHistory } from './estimate'
import { clock } from './plan'
import { INITIAL, messageOf, quietly, where, whyFailed } from './state'
import { SOURCES_PY, parseSources } from './sources'
import { TOKENLOG_PY, parseTokenLog } from './tokenlog'
import { TRACK_PY, mergeScan, noteRun, parseScan, settle, tracksAgents, withRunPart } from './track'
import { USAGE_PY, parseUsage } from './usage'

const schedule = atom({ plugin: 'eta-schedule', key: 'schedule' } as const, INITIAL.schedule)
const now = atom({ plugin: 'eta-schedule', key: 'now' } as const, INITIAL.now)
const usage = atom({ plugin: 'eta-schedule', key: 'usage' } as const, INITIAL.usage)
const usageError = atom({ plugin: 'eta-schedule', key: 'usageError' } as const, INITIAL.usageError)
const tokenLog = atom({ plugin: 'eta-schedule', key: 'tokenLog' } as const, INITIAL.tokenLog)
const tokenLogError = atom({ plugin: 'eta-schedule', key: 'tokenLogError' } as const, INITIAL.tokenLogError)
const agents = atom({ plugin: 'eta-schedule', key: 'agents' } as const, INITIAL.agents)
const plan = atom({ plugin: 'eta-schedule', key: 'plan' } as const, INITIAL.plan)
const runs = atom({ plugin: 'eta-schedule', key: 'runs' } as const, INITIAL.runs)
const leadHistory = atom({ plugin: 'eta-schedule', key: 'leadHistory' } as const, INITIAL.leadHistory)
const answers = atom({ plugin: 'eta-schedule', key: 'answers' } as const, INITIAL.answers)
const answersStated = atom({ plugin: 'eta-schedule', key: 'answersStated' } as const, INITIAL.answersStated)
const alert = atom({ plugin: 'eta-schedule', key: 'alert' } as const, INITIAL.alert)
const isAlertOn = atom({ plugin: 'eta-schedule', key: 'isAlertOn' } as const, INITIAL.isAlertOn)
const isAlertSoundOn = atom({ plugin: 'eta-schedule', key: 'isAlertSoundOn' } as const, INITIAL.isAlertSoundOn)
const activity = atom({ plugin: 'eta-schedule', key: 'activity' } as const, INITIAL.activity)
const sources = atom({ plugin: 'eta-schedule', key: 'sources' } as const, INITIAL.sources)
const openSources = atom({ plugin: 'eta-schedule', key: 'openSources' } as const, INITIAL.openSources)

/** The bars move this often. */
const TICK_MS = 15_000
/** The scans run this often. The journal scan backs up the live agent events. */
const SCAN_MS = 60_000

type Ran = { ok: true; stdout: string } | { ok: false; why: string }

/**
 * The ways to start Python, tried in order: python3 (Mac, Linux), then python and the py launcher
 * (Windows, where python3 is often missing or only a Microsoft Store stub). The first one that
 * really runs Python is kept for the rest of the session.
 */
const PYTHONS = ['python3', 'python', 'py'] as const
let python: string | undefined

/** Whether a failed start means "no such Python here" (so try the next), not a script error. */
const notFound = (stderr: string, exitCode: number | null | undefined): boolean =>
  exitCode === 9009 || /not (be )?found|not recognized|Microsoft Store|No such file|ENOENT/i.test(stderr)

/** Runs a python script; any failure (an exit code, output cut short, a throw) comes back as a reason. */
async function runPy($: EngineInterface, script: string, args: readonly string[], timeoutMs: number): Promise<Ran> {
  let why = 'no Python found (tried python3, python and py)'
  for (const cmd of python ? [python] : PYTHONS) {
    try {
      // -X utf8 reads and writes files as UTF-8 on Windows too, where the default is not. The
      // flags share one argument so the script stays at argv[3], where the tests look for it.
      const ran = await $.process.run([cmd, '-IXutf8', '-c', script, ...args], { timeoutMs })
      if (ran.exitCode !== 0 && !python && notFound(ran.stderr, ran.exitCode)) continue
      python = cmd
      if (ran.exitCode !== 0) return { ok: false, why: whyFailed(ran.stderr, ran.exitCode) }
      if (ran.isStdoutTruncated === true) return { ok: false, why: 'its output was cut short' }
      return { ok: true, stdout: ran.stdout }
    } catch (err) {
      why = messageOf(err).slice(0, 160)
      if (python) return { ok: false, why }
    }
  }
  return { ok: false, why }
}

/** Where the transcript look stopped, what it has read so far, and its last look, for the tool's reply. */
const lead: { offset: number; pending: Record<string, string>; carry: LeadCarry; log: LeadLog; bg: BackgroundTask[]; busy: boolean; at?: number; note: string } = {
  offset: 0,
  pending: {},
  carry: { asks: {} },
  log: { steps: [] },
  bg: [],
  busy: false,
  note: 'no look yet',
}

/** When agents or jobs were last seen working in the background (0: never in this session). */
const busy = { lastAt: 0 }

/**
 * Whether the lead's own turn is under way, as last heard live (turn.start, turn.complete, a tool
 * call of the lead's) or read from the transcript, and when. Unknown until either says.
 */
const turn: { state: 'working' | 'ended' | 'unknown'; at: number } = { state: 'unknown', at: 0 }

/** The lead's turn was heard starting, working or ending, at `at`. */
export function markTurn(state: 'working' | 'ended', at: number): void {
  turn.state = state
  turn.at = Math.max(turn.at, at)
}

/**
 * What the transcript look says of the turn: `ended` from a turn's end until the lead is seen at
 * work again, `last` the time of the last entry read. It counts only when it is newer than what
 * was heard live: an end read from before the turn that was heard starting is the turn before,
 * and a last entry from before an end that was heard is the turn that ended (its end is not written yet).
 */
function readTurn(carry: LeadCarry): void {
  if (carry.last === undefined) return
  if (carry.ended === true) {
    if (carry.last >= turn.at) markTurn('ended', carry.last)
  } else if (turn.state !== 'working' && carry.last > turn.at) markTurn('working', carry.last)
}

const timers: Array<{ cancel: () => void }> = []

/** Starts the ticks and the scans; a second session.start in the same load stops the first one's timers. */
export function startTimers($: EngineInterface): void {
  for (const timer of timers.splice(0)) timer.cancel()
  Object.assign(turn, { state: 'unknown', at: 0 })
  timers.push(
    $.clock.every(TICK_MS, () => quietly(tick($))),
    $.clock.every(SCAN_MS, () => quietly(scanAll($))),
  )
  quietly(scanAll($))
  quietly(seedLeadHistory($))
}

/** The store key that says the one-time look back was done, and its version (a higher one looks back again). */
export const SEED_KEY = 'leadSeeded'
// 2: the first look back stopped early and kept copies of forked sessions' lists; it is done again in full.
const SEED_VERSION = 2
/** How many of the newest past sessions the look back reads. */
const SEED_SESSIONS = 80
const seeding = { busy: false }

/**
 * Once, on the first load after this estimator arrived: reads the newest past sessions'
 * transcripts (every project) the way the live look reads this one, and puts their finished task
 * lists and tasks into the lead's history, so the first estimate already rests on real work
 * rather than a default. Only lengths and counts are kept, never any text. A failure leaves
 * the mark unset, so the next session start tries again.
 */
export async function seedLeadHistory($: EngineInterface): Promise<void> {
  if (seeding.busy) return
  seeding.busy = true
  try {
    const mark = await $.store.get(SEED_KEY).catch(() => SEED_VERSION)
    if (mark === SEED_VERSION) return
    const listed = await runPy($, SESSIONS_PY, [where.sessionId ?? '', String(SEED_SESSIONS)], 60_000)
    if (!listed.ok) return
    let sids: unknown
    try {
      sids = JSON.parse(listed.stdout)
    } catch {
      return
    }
    if (!Array.isArray(sids) || !sids.every(x => typeof x === 'string')) return
    let found: LeadHistory = { lists: [], tasks: [] }
    for (const sid of sids as string[]) {
      const ran = await runPy($, LEAD_PY, ['', sid, '0', '{}', '{}'], 120_000)
      const t = await $.clock.now()
      const scan = ran.ok ? parseLead(ran.stdout, t) : undefined
      // A transcript that cannot be read teaches nothing; the others still do.
      if (!scan) continue
      try {
        found = mergeLeadHistory(found, learnSession(scan.events, sid, t))
      } catch {
        // A transcript that cannot be folded teaches nothing; the others still do.
      }
    }
    await learnLead($, found)
    // The mark only once the store holds what was found: otherwise the next session start looks back again.
    const stored = await $.store.get(LEAD_HISTORY_KEY).then(readLeadHistory, () => undefined)
    if (stored === undefined || mergeLeadHistory(stored, found) !== stored) return
    await $.store.set(SEED_KEY, SEED_VERSION).catch(() => undefined)
  } finally {
    seeding.busy = false
  }
}

/** Moves the bars, settles agents whose end slipped past, and lets finished parts the mod made leave in time. */
async function tick($: EngineInterface): Promise<void> {
  // A /clear or a resume moves the session on with no event: the old one's alert and lead parts leave at the next tick.
  await followSession($).catch(() => undefined)
  const t = await $.clock.now()
  await update($, now, () => t)
  await reconcileList($).catch(() => undefined)
  // The transcript is read on every tick (only the bytes since the last look), so the lead's steps
  // are never more than a tick old; its estimate is of the time left from now, so it moves too.
  await scanLead($, true).catch(() => undefined)
  // The time again: the look just drew with a later one, and an older time here would take back an alert it raised.
  await drawLead($, await $.clock.now(), true).catch(() => undefined)
  await syncTracked($)
}

/**
 * Puts the lead's part, the background jobs' parts and the count of answers on the pane, from
 * what the transcript looks have gathered. `isTick` leaves the schedule's own time alone.
 */
async function drawLead($: EngineInterface, t: number, isTick = false): Promise<void> {
  const seen = await read($, agents)
  const kept = await read($, leadHistory)
  const going = await read($, runs)
  // A workflow run that has not ended is at work between its agents too.
  const view = { history: kept, sid: where.sessionId ?? '', isBusy: seen.some(a => a.status === 'running') || going.some(r => r.endedAt === undefined) || lead.bg.some(j => isHolding(j, lead.log, t)) }
  if (view.isBusy) busy.lastAt = Math.max(busy.lastAt, t)
  // What is at work right now, for the pane: with the turn ended and none of the rest, nothing in this session is working.
  const at: Activity = {
    // A question tool that is open stops the turn on the person, though the turn has not ended. (A permission prompt is
    // not counted here: nothing says when the person answered it, so it would read as a wait all through the tool's run.)
    leadTurn: lead.log.wait?.why === 'question' ? 'waiting' : turn.state,
    agents: seen.filter(a => a.status === 'running').length,
    runs: going.filter(r => r.endedAt === undefined).length,
    // Only jobs the lead still waits on: one left up long after the turn ended is a server, not work (see isHolding).
    jobs: lead.bg.filter(j => isHolding(j, lead.log, t)).length,
  }
  if (lead.log.wait?.why === 'question') at.waitFrom = lead.log.wait.from
  await update($, activity, prev => (JSON.stringify(prev) === JSON.stringify(at) ? prev : at))
  await update($, schedule, prev => settle(prev, withLeadParts(prev, lead.log, lead.bg, t, view, isTick), seen, t) ?? prev)
  const stated = await read($, answersStated)
  const next = answersView(lead.log, t, stated, view)
  await update($, answers, prev => (sameAnswers(prev, next) ? prev : next))
  await syncAlert($, t, view.isBusy)
}

const sameAnswers = (a: AnswersView | null, b: AnswersView | null) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Raises the red alert when the work stops to wait on the person and clears it when it goes on
 * (see alert.ts). The pane and the band above the prompt draw it from the state; the sound and
 * the notification go out once, when an alert begins.
 */
async function syncAlert($: EngineInterface, t: number, isBusy: boolean): Promise<void> {
  const base = alertFor(lead.log, isBusy, t, busy.lastAt)
  const prompt = permissionAlert(asking.size > 0 ? Math.min(...asking.values()) : undefined, t)
  // A permission prompt stops the work, a decision does not: the prompt goes over an open decision, under every other wait.
  const called = (base && base.why !== 'decision' ? base : prompt ?? base) ?? null
  // The switch as the store has it now: another open session may have changed it since this one read it.
  const held = await read($, isAlertOn)
  const isOn = called ? await kept($, ALERT_KEY, held) : held
  if (isOn !== held) await update($, isAlertOn, () => isOn)
  const want = isOn ? called : null
  const had = await read($, alert)
  if (sameAlert(had, want)) return
  await update($, alert, () => want)
  if (want) quietly(soundAlert($, want, t))
  else quietly(quietAlert($))
}

/** One of the person's switches as the store has it now, or as this session holds it when the store has none. */
async function kept($: EngineInterface, key: string, held: boolean): Promise<boolean> {
  const value = await $.store.get(key).catch(() => undefined)
  return typeof value === 'boolean' ? value : held
}

/** The permission prompts that are up, each by whose loop and which tool, with the time it went up. */
const asking = new Map<string, number>()

/**
 * A permission prompt went up (the engine asks the person whether a tool may run), or the tool
 * it was for ended or was refused. The engine has no event for the person's yes, so the tool's
 * end is what takes the prompt down; the next tick raises the alert if it is still up.
 */
export async function notePermission($: EngineInterface, who: string, isUp: boolean): Promise<void> {
  if (isUp) {
    if (!asking.has(who)) asking.set(who, await $.clock.now())
    return
  }
  if (!asking.delete(who)) return
  await drawLead($, await $.clock.now(), true)
}

/** The lead's turn ended: no prompt of the lead's is still up. */
export function dropPermissions(): void {
  for (const who of [...asking.keys()]) if (who.startsWith(':')) asking.delete(who)
}

/**
 * The alert's sound, once, and a notification that reaches the person only if they are away
 * (held 20 s and dropped if they come back first). Neither for an old wait found again on a
 * reload or a resume: that one is only shown.
 */
async function soundAlert($: EngineInterface, raised: Alert, t: number): Promise<void> {
  if (t - raised.since > FRESH_MS) return
  // One that comes back after another covered it (a question asked and answered, a permission prompt) is shown again,
  // not sounded again; the notification of the one that covered it is taken back.
  const key = `${raised.why}@${raised.since}`
  if (sounded.has(key)) return quietAlert($)
  sounded.add(key)
  // The sound switch as the store has it now (another open session may have turned it off).
  const held = await read($, isAlertSoundOn)
  const isSoundOn = await kept($, ALERT_SOUND_KEY, held)
  if (isSoundOn !== held) await update($, isAlertSoundOn, () => isSoundOn)
  if (isSoundOn) quietly($.audio.play({ asset: SOUND_ASSET }, { gain: 0.6 }))
  booking.out = $.ui.notify(alertWords(raised), { title: 'Claude needs you', key: NOTIFY_KEY, delayMs: NOTIFY_DELAY_MS, untilBack: true }).catch(() => undefined)
  await booking.out
}

/** The alerts already sounded in this session, each by why and start. */
const sounded = new Set<string>()

/** The notification call still on its way out, if any: a cancel sent before it lands takes back nothing. */
const booking: { out: Promise<unknown> } = { out: Promise.resolve() }

/** The alert is over: a notification still held or shown is taken back. */
async function quietAlert($: EngineInterface): Promise<void> {
  await booking.out
  await $.ui.cancelNotify(NOTIFY_KEY).catch(() => undefined)
}

/** The person turned the alert on or off on the pane: it takes effect now, not at the next tick. */
export async function refreshAlert($: EngineInterface): Promise<void> {
  await drawLead($, await $.clock.now(), true)
}

/**
 * The lead's turn ended, heard live: from here it waits (on the person, unless agents or jobs
 * still work in the background). The transcript look says the same within the minute.
 */
export async function noteTurnEnd($: EngineInterface, isStopped = false): Promise<void> {
  // The list as the transcript has it now: a wrap_up, or a last step ticked off just before the turn ended, is read first.
  const t = await $.clock.now()
  markTurn('ended', t)
  await scanLead($).catch(() => undefined)
  // A turn the person stopped themselves is a wait too, but no surprise to them (see alert.ts).
  if (!lead.log.wait) lead.log = { ...lead.log, listMoved: false, wait: { from: t, why: 'turn', ...(isStopped ? { isStopped: true } : {}), ...(lead.log.listMoved ? { isMidList: true } : {}) } }
  await drawLead($, t)
}

/**
 * The person sent a message, heard live: the wait is over and was not working time. The
 * transcript look records the same wait from the transcript's own times.
 */
export async function notePrompt($: EngineInterface, e: { origin?: { kind: string }; turnId?: string }): Promise<void> {
  // The person's own message is their word on a decision put at the last turn's end: its alert goes now, not at the next look.
  if (lead.log.askedAt !== undefined && isPersons(e)) {
    const decided: LeadLog = { ...lead.log }
    delete decided.askedAt
    lead.log = decided
    if (!lead.log.wait || lead.log.wait.why === 'question') return drawLead($, await $.clock.now())
  }
  const wait = lead.log.wait
  // A question tool's wait ends only with its answer.
  if (!wait || wait.why === 'question') return
  // Delivered into a running turn, or a notification, a schedule or another session: not the person's answer.
  // The lead is at work, so a turn's end stops being a wait, and it was not a wait on the person.
  const isPerson = isPersons(e)
  if (e.turnId !== undefined || !isPerson) {
    // A blocked wrap-up's wait ends with the person's message even when it lands in a turn something else started.
    if (wait.why !== 'turn' && !(wait.why === 'answer' && isPerson)) return
    const woken: LeadLog = { ...lead.log }
    delete woken.wait
    lead.log = woken
    return drawLead($, await $.clock.now())
  }
  const t = await $.clock.now()
  const log: LeadLog = { ...lead.log, idle: withIdle(lead.log.idle ?? [], wait.from, t) }
  delete log.wait
  lead.log = log
  await drawLead($, t)
}

/**
 * True for the person's own message: typed here ('composer') or sent from their phone or the web
 * ('bridge'), the only ones the transcript look reads as theirs. Everything else wakes the lead
 * without answering it: a job's notice, a schedule, another session, and the app's own notices
 * (a side session finished, linked sessions' status), which arrive as 'sdk' or 'unclassified'.
 */
const isPersons = (e: { origin?: { kind: string } }) => e.origin === undefined || e.origin.kind === 'composer' || e.origin.kind === 'bridge'

/**
 * The lead called its task list, heard live: it is at work, so a wait no message ended (the
 * turn was woken by a background job or another session) is over. A question tool's wait is not.
 */
export async function noteWorking($: EngineInterface, isAtList = false): Promise<void> {
  const wasEnded = turn.state !== 'working'
  markTurn('working', await $.clock.now())
  const wait = lead.log.wait
  // A blocked wrap-up's wait outlasts a turn something else started; the list taken up again ends it.
  if (!wait || wait.why === 'question' || (wait.why === 'answer' && !isAtList)) {
    // Still, the pane hears at once that the lead is at work again.
    if (wasEnded) await drawLead($, await $.clock.now(), true)
    return
  }
  const log: LeadLog = { ...lead.log }
  delete log.wait
  lead.log = log
  await drawLead($, await $.clock.now())
}

/** A question tool came back with its answer, heard live: its wait is over now (the transcript look records the answer and its time). */
export async function noteAnswered($: EngineInterface): Promise<void> {
  if (lead.log.wait?.why !== 'question') return
  const log: LeadLog = { ...lead.log }
  delete log.wait
  lead.log = log
  await drawLead($, await $.clock.now())
}

/**
 * The lead's own count of the answers it still needs from the person, from update_schedule: it
 * stands for the task under way and counts down as answers arrive. Null clears it.
 */
export async function stateAnswers($: EngineInterface, n: number | null): Promise<void> {
  const t = await $.clock.now()
  await update($, answersStated, () => (n === null ? null : { n, answeredThen: lead.log.answered ?? 0, at: t }))
  await drawLead($, t)
}

/** Every scan, each on its own. */
async function scanAll($: EngineInterface): Promise<void> {
  await followSession($).catch(() => undefined)
  quietly(countTokens($))
  quietly(refreshTokenLog($))
  quietly(scanAgents($))
  quietly(scanLead($))
  quietly(scanSources($))
}

const looking = { busy: false, last: '' }

/** Where the lead and its helpers went, from the transcripts; a failed look leaves the last lists up. */
export async function scanSources($: EngineInterface): Promise<void> {
  const sid = where.sessionId
  if (looking.busy || sid === undefined || where.cwd === undefined) return
  looking.busy = true
  try {
    const ran = await runPy($, SOURCES_PY, [where.cwd, sid], 60_000)
    if (!ran.ok || where.sessionId !== sid) return
    const said = sid + ran.stdout
    if (said === looking.last) return
    const found = parseSources(ran.stdout)
    if (!found) return
    looking.last = said
    await update($, sources, () => found)
  } finally {
    looking.busy = false
  }
}

/**
 * Keeps the session id current. After a /clear or a resume the process goes on under another
 * id with no session.start, so the transcript look starts over on the new transcript, and the
 * old one's task list and lead parts leave.
 */
async function followSession($: EngineInterface): Promise<void> {
  const id = await $.session.id()
  if (id === where.sessionId) return
  const isMove = where.sessionId !== undefined
  where.sessionId = id
  if (!isMove) return
  Object.assign(lead, { offset: 0, pending: {}, carry: { asks: {} }, log: { steps: [] }, bg: [], note: 'no look yet' })
  delete lead.at
  busy.lastAt = 0
  asking.clear()
  sounded.clear()
  const t = await $.clock.now()
  // A /clear or a resume is typed at the prompt, between turns: the turn has ended, until one is heard starting.
  Object.assign(turn, { state: 'ended', at: t })
  await update($, plan, () => [])
  await update($, answers, () => null)
  await update($, answersStated, () => null)
  await update($, alert, () => null)
  looking.last = ''
  await update($, sources, () => ({}))
  await update($, openSources, () => [])
  quietly(quietAlert($))
  await update($, schedule, prev => withoutLeadParts(prev, t) ?? prev)
}

const counting = { busy: false }

/** Counts this session's and this project's tokens from the transcripts. */
export async function countTokens($: EngineInterface): Promise<void> {
  if (counting.busy || where.cwd === undefined || where.sessionId === undefined) return
  counting.busy = true
  try {
    const ran = await runPy($, USAGE_PY, [where.cwd, where.sessionId], 300_000)
    const t = await $.clock.now()
    const report = ran.ok ? parseUsage(ran.stdout, t) : undefined
    if (report) {
      await update($, usage, () => report)
      await update($, usageError, () => null)
    } else {
      const why = ran.ok ? 'its answer could not be read' : ran.why
      await update($, usageError, () => `Token count failed: ${why}`)
    }
  } finally {
    counting.busy = false
  }
}

const logging = { busy: false }

/** Adds finished workflow runs from every project to token_log.csv and reads back a summary. */
export async function refreshTokenLog($: EngineInterface): Promise<void> {
  if (logging.busy) return
  logging.busy = true
  try {
    const ran = await runPy($, TOKENLOG_PY, [], 120_000)
    const t = await $.clock.now()
    const log = ran.ok ? parseTokenLog(ran.stdout, t) : undefined
    if (log) {
      await update($, tokenLog, () => log)
      await update($, tokenLogError, () => null)
    } else {
      // The pane keeps the last summary and says why this look failed.
      const why = ran.ok ? 'its answer could not be read' : ran.why
      await update($, tokenLogError, () => `Token log not read: ${why}`)
    }
  } finally {
    logging.busy = false
  }
}

/** The journal scan's last look, for the tool's reply. */
const scanning: { busy: boolean; at?: number; note: string } = { busy: false, note: 'no scan yet' }

/**
 * Reads this session's workflow journals into the agent records: agents that started before
 * the mod loaded, and stopped runs whose agents never finished. It skips only when some part
 * exists, none follows agents, and every known run has ended (an empty run list means the runs
 * are not known yet, so it looks).
 */
export async function scanAgents($: EngineInterface): Promise<void> {
  if (scanning.busy || where.cwd === undefined || where.sessionId === undefined) return
  const s = await read($, schedule)
  const known = await read($, runs)
  if (s.parts.length > 0 && !tracksAgents(s) && known.length > 0 && known.every(r => r.endedAt !== undefined)) return
  scanning.busy = true
  try {
    const ran = await runPy($, TRACK_PY, [where.cwd, where.sessionId], 60_000)
    const t = await $.clock.now()
    scanning.at = t
    const found = ran.ok ? parseScan(ran.stdout, t) : undefined
    if (!found) {
      // The live events still count; the next scan tries again.
      scanning.note = `scan failed: ${ran.ok ? 'its answer could not be read' : ran.why}`
      return
    }
    const going = found.runs.filter(r => r.endedAt === undefined)
    scanning.note = `${found.runs.length} workflow runs seen, ${going.length} still going`
    if (found.runs.length > 0) await update($, runs, list => found.runs.reduce(noteRun, list))
    if (found.agents.length > 0) {
      await update($, agents, list => mergeScan(list, found.agents))
      // Agents the journals say finished go into the history (a write only when one is new).
      await learnFinished($)
    }
    // A run still going that no part follows (one that started before the mod loaded) gets its part.
    const seen = await read($, agents)
    for (const run of going) await update($, schedule, prev => settle(prev, withRunPart(prev, run, t), seen, t) ?? prev)
    await syncTracked($)
  } finally {
    scanning.busy = false
  }
}

/**
 * The lead's own work, from the session's transcript (see lead.ts): the task list's current
 * step as the "lead" part and each background shell job as a part. It reads from where the
 * last look stopped; a reload starts over from the top, which gives the same state.
 */
export async function scanLead($: EngineInterface, isTick = false): Promise<void> {
  if (lead.busy || where.cwd === undefined || where.sessionId === undefined) return
  lead.busy = true
  try {
    const sessionId = where.sessionId
    const ran = await runPy($, LEAD_PY, [where.cwd, sessionId, String(lead.offset), JSON.stringify(lead.pending), JSON.stringify(lead.carry)], 60_000)
    const t = await $.clock.now()
    // The session moved on while this look ran: its answer is for the old transcript.
    if (where.sessionId !== sessionId) return
    lead.at = t
    const found = ran.ok ? parseLead(ran.stdout, t) : undefined
    if (!found) {
      lead.note = `transcript look failed: ${ran.ok ? 'its answer could not be read' : ran.why}`
      return
    }
    const folded = foldLead(lead.log, lead.bg, found.events, sessionId)
    lead.offset = found.offset
    lead.pending = found.pending
    lead.carry = found.carry
    readTurn(found.carry)
    lead.bg = folded.bg
    // Lists and tasks that finished go into the kept history (a store write only when one is new).
    const learned = folded.log.learned
    const log: LeadLog = { ...folded.log }
    delete log.learned
    lead.log = log
    // A list's count of answers stated for an earlier task no longer stands.
    const stated = await read($, answersStated)
    if (stated && log.task && log.task.start > stated.at) {
      // Stated in the turn that then set this task's list (no message from the person since): the count is for this task.
      const start = log.task.start
      const isSameTurn = (log.turnStart ?? 0) <= stated.at
      await update($, answersStated, () => (isSameTurn ? { ...stated, at: start } : null))
    }
    if (learned) await learnLead($, learned).catch(() => undefined)
    const running = lead.bg.filter(j => j.status === 'running').length
    const n = lead.log.steps.length
    const cur = lead.log.steps.findIndex(s => s.status === 'in_progress')
    const steps = n === 0 ? 'no task list' : cur >= 0 ? `task list step ${cur + 1} of ${n}` : `task list of ${n}, none in progress`
    lead.note = `${steps}, ${running} background job${running === 1 ? '' : 's'} running`
    if (n > 0) await update($, plan, () => lead.log.steps)
    await drawLead($, t, isTick)
    await syncTracked($)
  } finally {
    lead.busy = false
  }
}

/** How tracking is doing, for the tool's reply: agents running, the last journal scan and transcript look. */
export async function trackingNote($: EngineInterface, utcOffsetMinutes: number): Promise<string> {
  const running = (await read($, agents)).filter(a => a.status === 'running').length
  const scanned = scanning.at === undefined ? 'no scan yet' : `last scan ${clock(scanning.at, utcOffsetMinutes)}: ${scanning.note}`
  const looked = lead.at === undefined ? 'lead: no look yet' : `lead at ${clock(lead.at, utcOffsetMinutes)}: ${lead.note}`
  return `Tracking: ${running} agent${running === 1 ? '' : 's'} running, ${scanned}; ${looked}.`
}
