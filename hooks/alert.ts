// The red alert: when the work is stopped waiting on the person, the pane shows a pulsing red
// bar, the band above the prompt says so, a sound plays once, and a notification goes out if
// they are away. Pure rules here; scans.ts raises and clears it, pane.tsx and register.tsx draw it.
//
// An alert is for a moment the person has to act: a question tool that is open, a wrap-up that
// said the work waits on an answer, a decision put to them at the end of a turn (a wrap-up that
// asks, even when no work waits on it), a turn that set or moved the task list and then ended
// with steps left, staying ended for a minute with nothing working in the background, or a
// permission prompt left unanswered for ten seconds. A turn the person stopped themselves is no
// alert (they know), and neither is a turn that simply ends with nothing asked.
import type { Alert } from '../types'
import { waitOn } from './lead'
import type { LeadLog } from './lead'

const MIN = 60_000
/** A turn that ended with steps left becomes an alert only once it has stayed ended this long: often a job or a helper wakes it within seconds. */
export const TURN_GRACE_MS = MIN
/** The sound and the notification go out only for an alert that began this recently: a wait found again after a reload or a resume is shown, not sounded. */
export const FRESH_MS = 2 * MIN
/** The notification is held this long and thrown away if the person comes back first, so it only reaches someone who left. */
export const NOTIFY_DELAY_MS = 20_000
/** The notification's key (sent again it replaces itself; cancelled when the alert ends) and the sound's file. */
export const NOTIFY_KEY = 'red-alert'
export const SOUND_ASSET = 'sounds/red-alert.wav'
/** Store keys for the person's choices: the whole alert, and its sound. */
export const ALERT_KEY = 'isAlertOn'
export const ALERT_SOUND_KEY = 'isAlertSoundOn'

/** The alert the log calls for right now, if any (see the rules above). `isBusy`: agents or jobs still work in the background. */
export function alertFor(log: LeadLog, isBusy: boolean, now: number, lastBusyAt = 0): Alert | undefined {
  const wait = waitOn(log, isBusy)
  // A decision put to the person at the last turn's end and not yet answered: theirs to make, whatever else goes on.
  const decision: Alert | undefined = log.askedAt !== undefined ? { since: log.askedAt, why: 'decision' } : undefined
  if (!wait) return decision
  // A turn's end is a wait on the person from the turn's end or, when agents or jobs worked on after it, from when they were last seen.
  const since = wait.why === 'turn' ? Math.max(wait.from, lastBusyAt) : wait.from
  // Only a turn that had set or moved the task list: a list left open long ago does not make every later turn's end an alert.
  if (wait.why === 'turn' && (wait.isStopped === true || wait.isMidList !== true || now - since < TURN_GRACE_MS)) return decision
  return { since, why: wait.why }
}

/** A permission prompt becomes an alert only once it has stayed up this long: one answered at once never sounds. */
export const PERMISSION_GRACE_MS = 10_000

/** The alert for a permission prompt up since `from`, if it has stayed up long enough. */
export const permissionAlert = (from: number | undefined, now: number): Alert | undefined =>
  from !== undefined && now - from >= PERMISSION_GRACE_MS ? { since: from, why: 'permission' } : undefined

/** What the alert is about, in a few words (a question tool is also a plan to approve or a session offered, so it is "an answer"). */
export const alertWords = (alert: Alert): string =>
  alert.why === 'permission'
    ? 'Claude needs your permission to go on'
    : alert.why === 'decision'
      ? 'Claude has a decision for you'
      : alert.why === 'question'
      ? 'Claude needs an answer from you'
      : alert.why === 'answer'
        ? 'Claude is waiting on your answer'
        : 'Claude stopped with steps left and is waiting on you'

/** True when the two are the same alert (or both none). */
export const sameAlert = (a: Alert | null, b: Alert | null) => (a === null || b === null ? a === b : a.since === b.since && a.why === b.why)

/** The bar's height in pixels. */
export const ALERT_H = 14

/**
 * The pulsing red bar: a red band that brightens and dims once a second between two lamps that
 * flash in turn, with "RED ALERT" in the middle. SMIL only and no negative begin (the app's
 * renderer needs both); the same few hundred characters at any width.
 */
export function alertSvg(width: number, height = ALERT_H): string {
  const w = Math.max(80, Math.round(Number.isFinite(width) ? Math.min(width, 2000) : 80))
  const h = height
  const lamp = h - 4
  const pulse = (begin: string) => `<animate attributeName="fill-opacity" values="1;0.2;1" dur="1s" begin="${begin}" repeatCount="indefinite"/>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    // A dark red that stays, under a bright red that fades out and in: the white words read at every moment on a light theme too.
    `<rect width="${w}" height="${h}" rx="3" fill="#8e1c1c"/>` +
    `<rect width="${w}" height="${h}" rx="3" fill="#d32f2f">` +
    `<animate attributeName="fill-opacity" values="1;0;1" dur="1s" repeatCount="indefinite"/></rect>` +
    `<rect x="2" y="2" width="${lamp * 2}" height="${lamp}" rx="2" fill="#ff5252">${pulse('0s')}</rect>` +
    `<rect x="${w - 2 - lamp * 2}" y="2" width="${lamp * 2}" height="${lamp}" rx="2" fill="#ff5252">${pulse('0.5s')}</rect>` +
    `<text x="${w / 2}" y="${h - 3.5}" text-anchor="middle" font-family="sans-serif" font-size="${h - 4}" font-weight="700" fill="#ffffff">RED ALERT</text>` +
    `</svg>`
  )
}

/** The terminal's bar: red blocks either side of the words, swapping with each tick so it reads as flashing. */
export function alertText(now: number): string {
  const lit = Math.floor(now / 15_000) % 2 === 0
  return lit ? '█▓▒ RED ALERT ▒▓█' : '▒▓█ RED ALERT █▓▒'
}
