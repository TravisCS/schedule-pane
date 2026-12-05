// The names every module shares, the state's first values, and the session the scans read.
// The state library wants each atom declared in the file that reads or writes it, so each
// module declares the ones it uses, with these first values (the keys are in types/index.d.ts).
import type { EngineInterface, PluginState } from 'claude-code'

export const PANE = 'eta-schedule'
export const TITLE = 'Schedule'
export const MIN = 60_000

/** Store keys for the choices the person makes on the pane. */
export const LOG_KEY = 'isLogShown'

/** This machine's offset from UTC in minutes, used for clock times until the lead sends one. */
export function localOffset(at: number): number {
  const offset = -new Date(at).getTimezoneOffset()
  return Number.isFinite(offset) ? offset : 0
}

/** Each state key's value until something is written. */
export const INITIAL: PluginState['eta-schedule'] = {
  schedule: { title: 'Schedule', utcOffsetMinutes: localOffset(Date.now()), parts: [], updatedAt: 0 },
  // The time of the last tick; every write redraws the pane so the bars move.
  now: 0,
  usage: null,
  usageError: null,
  // The token log across projects (token_log.csv), folded away unless asked for.
  tokenLog: null,
  tokenLogError: null,
  isLogShown: false,
  // What tracking follows: agents seen starting and ending, the desktop task list, workflow runs.
  agents: [],
  plan: [],
  runs: [],
  // How long finished agents took, for estimates; kept in the store (see estimate.ts).
  history: [],
  // How long the lead's own finished task lists took and how often its tasks needed the person; kept in the store.
  leadHistory: { lists: [], tasks: [] },
  // The count of answers still needed from the person: what the pane shows, and the lead's own count when it gave one.
  answers: null,
  answersStated: null,
  // The red alert while the work waits on the person, and the person's choices: the alert at all, and its sound.
  alert: null,
  isAlertOn: true,
  isAlertSoundOn: true,
  // What is at work in this session right now (see Activity); unknown until the first look.
  activity: { leadTurn: 'unknown', agents: 0, runs: 0, jobs: 0 },
  // Where the lead and each helper went (see sources.ts), and which of those lists the person has open.
  sources: {},
  openSources: [],
}

/** The session the scans read: its folder (from session.start) and its id (a /clear or a resume moves it on). */
export const where: { cwd?: string; sessionId?: string } = {}

/** Opens the pane; says why it is not drawn, or undefined when it is. Never throws. */
export async function openPane($: EngineInterface): Promise<string | undefined> {
  try {
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    return opened.isPlaced ? undefined : opened.reason
  } catch (err) {
    return messageOf(err)
  }
}

/** The last line of a failed run's error output, or its exit code, cut short. */
export function whyFailed(stderr: string, exitCode: number, max = 160): string {
  return (stderr.trim().split('\n').pop() || `exit ${exitCode}`).slice(0, max)
}

/** An error's message, for a note. */
export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Lets a promise run on its own; a failure is dropped (the next tick or scan tries again). */
export function quietly(work: Promise<unknown>): void {
  work.catch(() => undefined)
}
