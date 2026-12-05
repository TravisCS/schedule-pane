// The pane's drawing: the heading (where the schedule stands), the overall bar with its sprite,
// a row per part, the token totals and the token log. Graphic surfaces get pixel art; the terminal gets text.
//
// What it may say (the rules are in plan.ts, standing and headline):
//   - a finish time only while work is running and nothing holds it; "Waiting on you", "Blocked"
//     or "Nothing is running" otherwise, with no clock time;
//   - a part that waits on the person shows how long it has waited, never a countdown or a bar;
//   - a running part past its estimate says by how much and draws a stripe, never a full bar;
//   - every time is marked as an estimate, with where it came from under it.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { Alert, SchedulePart, ScheduleStatus, SourceOwner } from '../types'
import type { Window } from './plan'
import { ALERT_H, ALERT_KEY, ALERT_SOUND_KEY, alertSvg, alertText, alertWords } from './alert'
import { answersText, clock, clockRange, duration, durationRange, estimateText, fill, foldedText, headline, isOver, isUnknown, isWaiting, leftText, nowText, rowsToDraw, sourceOf, standing, unknownText } from './plan'
import { WALKER_H, pusherAt, walkerSvg } from './pushers'
import { refreshAlert, refreshTokenLog, scanSources } from './scans'
import { ALL_KEY, MAIN, MAX_FOOT, copyText, countOf, everyone, groupsOf, linkTo, nameOfSource, ownersOf, placeOf } from './sources'
import { costumeOf, holidayOf, seedOf, spriteSvg, spriteText } from './sprites'
import type { SpriteStatus } from './sprites'
import { INITIAL, LOG_KEY, MIN, openPane, quietly } from './state'
import { breakdown, compact, day } from './usage'

const schedule = atom({ plugin: 'eta-schedule', key: 'schedule' } as const, INITIAL.schedule)
const now = atom({ plugin: 'eta-schedule', key: 'now' } as const, INITIAL.now)
const usage = atom({ plugin: 'eta-schedule', key: 'usage' } as const, INITIAL.usage)
const usageError = atom({ plugin: 'eta-schedule', key: 'usageError' } as const, INITIAL.usageError)
const tokenLog = atom({ plugin: 'eta-schedule', key: 'tokenLog' } as const, INITIAL.tokenLog)
const tokenLogError = atom({ plugin: 'eta-schedule', key: 'tokenLogError' } as const, INITIAL.tokenLogError)
const isLogShown = atom({ plugin: 'eta-schedule', key: 'isLogShown' } as const, INITIAL.isLogShown)
const answers = atom({ plugin: 'eta-schedule', key: 'answers' } as const, INITIAL.answers)
const alert = atom({ plugin: 'eta-schedule', key: 'alert' } as const, INITIAL.alert)
const isAlertOn = atom({ plugin: 'eta-schedule', key: 'isAlertOn' } as const, INITIAL.isAlertOn)
const isAlertSoundOn = atom({ plugin: 'eta-schedule', key: 'isAlertSoundOn' } as const, INITIAL.isAlertSoundOn)
const activity = atom({ plugin: 'eta-schedule', key: 'activity' } as const, INITIAL.activity)
const agents = atom({ plugin: 'eta-schedule', key: 'agents' } as const, INITIAL.agents)
const sources = atom({ plugin: 'eta-schedule', key: 'sources' } as const, INITIAL.sources)
const openSources = atom({ plugin: 'eta-schedule', key: 'openSources' } as const, INITIAL.openSources)

const SPRITE_STATUS: Record<ScheduleStatus, SpriteStatus> = {
  pending: 'waiting',
  running: 'running',
  done: 'done',
  failed: 'failed',
  blocked: 'blocked',
}

const COLOR: Record<ScheduleStatus, string> = {
  pending: 'inactive',
  running: 'suggestion',
  done: 'success',
  failed: 'error',
  blocked: 'warning',
}

/** The most projects the token log lists. */
const MAX_PROJECTS = 15

const cutName = (name: string, max = 28) => (name.length <= max ? name : `${name.slice(0, max - 3).trimEnd()}...`)

/**
 * A part's line on the right: how long it took, how far along it is and when it is estimated to
 * end, or why no time can be said. A clock time appears only for work that is running with an
 * estimate and for pending work behind it (the window says which, see plan.ts).
 */
export function rightText(part: SchedulePart, t: number, tz: number, w: Window, nameOf: (id: string) => string | undefined = () => undefined): string {
  switch (part.status) {
    case 'done':
      return part.startedAt !== undefined && part.finishedAt !== undefined ? `done in ${duration(part.finishedAt - part.startedAt)}` : 'done'
    case 'failed':
      return 'failed'
    case 'blocked': {
      // A wait has no end that can be said: only what it waits on and how long it has waited.
      const sofar = part.blockedAt !== undefined ? ` · ${duration(Math.max(0, t - part.blockedAt))} so far` : ''
      return isWaiting(part) ? `waiting on ${part.waitingOn}${sofar}` : `blocked${sofar}`
    }
    case 'running': {
      const elapsed = t - (part.startedAt ?? t)
      // A background job still up long after the turn ended: not work, only how long it has been up.
      if (w.open === 'up') return `still up in the background · ${duration(elapsed)} so far`
      // Marked running by hand while nothing in this session is at work: no countdown with nobody working.
      // This comes before "no estimate": a part nobody works on is not "working".
      if (w.open === 'stalled') return `nothing working on it · marked running ${duration(elapsed)} ago`
      // The lead's turn is stopped on an open question: the part stands still, with no end that can be said.
      if (w.open === 'paused') return `paused on your answer · ${part.noEstimate ? 'no estimate' : `est. ${estimateText(part)}`}`
      // Nothing to estimate from: say so and how long it has run, never a made-up end.
      if (isUnknown(part)) return `working, no estimate yet · ${duration(elapsed)} so far`
      // The lead's own part: working time left (waits on the person are not in it).
      if (part.eta?.leftMid !== undefined) return `${leftText(part.eta.leftMid)} · est. end ${clockRange(w.endLo, w.endHi, tz)}`
      // Past its estimate: by how much, and how much longer parts that overran this far went on.
      if (isOver(part, t)) return `over by ${duration(elapsed - part.estimateMax * MIN)} · likely ${durationRange(w.endLo - t, w.endHi - t)} more`
      return `${duration(elapsed)} of est. ${estimateText(part)} · est. end ${clockRange(w.endLo, w.endHi, tz)}`
    }
    default: {
      const est = part.noEstimate ? 'no estimate' : `est. ${estimateText(part)}`
      // A start time only behind work that is running; otherwise what it comes after, or that it has not started.
      if (w.isTimed) return `${est} · est. start ~${clock(w.startLo, tz)}`
      const ahead = w.open === 'behind' && w.behind !== undefined ? nameOf(w.behind) : undefined
      return ahead !== undefined ? `${est} · after ${cutName(ahead)}` : `not started · ${est}`
    }
  }
}

/**
 * The line under a part that says where its time came from, or why it shows none: Claude's guess,
 * a measured time, the work left after the person's step, an estimate that is not counted while
 * the part is blocked, or that nothing is working on it.
 */
export function sourceText(part: SchedulePart, t: number, w: Window): string | undefined {
  if (part.status === 'done' || part.status === 'failed') return undefined
  const from = sourceOf(part)
  if (part.status === 'blocked') {
    if (isWaiting(part)) return part.eta?.leftMid !== undefined && from ? `${leftText(part.eta.leftMid).replace(' left', ' of work left')} once you answer · ${from.words}` : undefined
    return part.estimateMax > 0 && !part.noEstimate ? `Claude's guess for this part, ${estimateText(part)}, is not counted while it is blocked` : undefined
  }
  if (w.open === 'stalled') return 'no turn, agent or job in this session is at work on it'
  if (w.open === 'up') return 'likely a server: not counted as work or in any finish time'
  if (!from) return undefined
  if (w.open === 'paused') return `${from.words} · what is left of it is counted in the work after your answer`
  // Past its estimate, "likely N more" is not the estimate any more: it comes from how far earlier agents ran past theirs (OVERRUN in plan.ts).
  if (isOver(part, t)) return `past its estimate of ${estimateText(part)} · ${from.words} · "likely" from how far earlier agents ran past theirs`
  return from.words
}

/** A whole number of cells from 0 to `max`, whatever comes in. */
const cellsOf = (n: number, max: number) => (Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0)

/** Pixels per bar cell, for the working stripe drawn in place of a text bar. */
const CELL_PX = 7
const STRIPE_H = 10

/**
 * The working stripe a part with no estimate yet shows instead of a fill: diagonal bands that
 * slide along forever (SMIL, no negative begin). One band tile repeated by a pattern, so it is
 * the same few hundred characters at any width (twenty of them on a pane stay small).
 */
export function stripeSvg(width: number, height = STRIPE_H, color = '#d97757'): string {
  const w = Math.max(16, Math.round(Number.isFinite(width) ? Math.min(width, 2000) : 16))
  const h = height
  const period = 12
  const band = 5
  // One band and the tail of the one before it, so the tile meets its neighbors seamlessly.
  const tile = `M0 ${h}L${h} 0h${band}L${band} ${h}ZM${-period} ${h}L${h - period} 0h${band}L${band - period} ${h}Z`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><clipPath id="eta-track"><rect width="${w}" height="${h}" rx="2"/></clipPath>` +
    `<pattern id="eta-band" width="${period}" height="${h}" patternUnits="userSpaceOnUse"><path d="${tile}" fill="${color}" fill-opacity="0.75"/></pattern></defs>` +
    `<g clip-path="url(#eta-track)"><rect width="${w}" height="${h}" fill="#8b949e" fill-opacity="0.25"/>` +
    `<rect x="${-period}" width="${w + period}" height="${h}" fill="url(#eta-band)">` +
    `<animateTransform attributeName="transform" type="translate" from="0 0" to="${period} 0" dur="1s" repeatCount="indefinite"/>` +
    `</rect></g></svg>`
  )
}

/** The terminal's working stripe: a band pattern that shifts a step with each tick. */
export function stripeText(cells: number, t: number): string {
  const phase = Math.floor(t / 15_000) % 4
  const n = cellsOf(cells, 400)
  let out = ''
  for (let i = 0; i < n; i++) out += '▓▒░░'[(i + 4 - phase) % 4]
  return out
}

/** The red bar's width on the band above the prompt, in pixels. */
const BAND_ALERT_W = 140

/**
 * The red alert on the band above the prompt: the pulsing bar (text on the terminal), what the
 * work is waiting on, and a button that opens the Schedule pane; under it, whatever else draws there.
 */
export async function drawAlertBand($: EngineInterface, e: RenderInput<'AbovePrompt'>, raised: Alert, rest: RenderElement) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const Svg = e.surface === 'terminal' ? undefined : $.ui.resolve(e).Svg
  // The terminal's text swaps with each tick: reading the tick's time here draws the band again when it moves.
  const t = Svg ? 0 : await read($, now)
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1} alignItems="center">
        {Svg ? (
          <Svg source={alertSvg(BAND_ALERT_W)} alt={`Red alert: ${alertWords(raised)}`} width={BAND_ALERT_W} height={ALERT_H} />
        ) : (
          <Text bold color="error">
            {alertText(t)}
          </Text>
        )}
        <Text bold color="error">
          {alertWords(raised)}
        </Text>
        <Button key="alert-open" plain dimColor label="▸schedule" onPress={() => quietly(openPane($))} />
      </Box>
      {rest}
    </Box>
  )
}

/** Draws the pane for one surface. */
export async function drawPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const { Box, Text, Button, Link } = $.ui.resolve(e)
  // Pixel art on a graphic surface; the terminal gets text.
  const Svg = e.surface === 'terminal' ? undefined : $.ui.resolve(e).Svg
  const s = await read($, schedule)
  const log = await read($, tokenLog)
  const logError = await read($, tokenLogError)
  const showLog = await read($, isLogShown)
  const tick = await read($, now)
  const tokens = await read($, usage)
  const tokenError = await read($, usageError)
  const count = await read($, answers)
  const raised = await read($, alert)
  const alertOn = await read($, isAlertOn)
  const soundOn = await read($, isAlertSoundOn)
  const atWork = await read($, activity)
  const crew = await read($, agents)
  const went = await read($, sources)
  const opened = await read($, openSources)
  const t = Math.max(tick, s.updatedAt)
  const tz = s.utcOffsetMinutes
  const given = e.props.bodyColumns
  const columns = typeof given === 'number' && Number.isFinite(given) ? given : 40
  const width = Math.max(10, Math.min(60, columns - 2))
  const holiday = holidayOf(t)

  const bar = (frac: number, color: string, cells = width) => {
    const n = cellsOf(frac * cells, cells)
    return (
      <Box flexDirection="row">
        <Text mono color={color}>
          {'█'.repeat(n)}
        </Text>
        <Text mono color="subtle">
          {'░'.repeat(cells - n)}
        </Text>
      </Box>
    )
  }

  // A part's sprite: pixel art on a graphic surface, a text face on the terminal.
  const sprite = (part: SchedulePart, index: number) => {
    const status = SPRITE_STATUS[part.status]
    const costume = costumeOf(holiday, part.id)
    if (!Svg) return <Text>{spriteText(status, costume)}</Text>
    const motion = status === 'running' ? { seed: seedOf(part.id) } : undefined
    return <Svg source={spriteSvg(index, status, costume, motion)} alt={`${part.name}: ${part.status}`} width={30} height={30} />
  }


  // The token log, folded away unless asked for.
  const logBlock = () => (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold dimColor>
          TOKEN LOG
        </Text>
        <Button
          key="log-toggle"
          plain
          dimColor
          label={showLog ? 'hide token log' : 'show token log'}
          onPress={async () => {
            const next = !(await read($, isLogShown))
            await update($, isLogShown, () => next)
            await $.store.set(LOG_KEY, next).catch(() => undefined)
            if (next) quietly(refreshTokenLog($))
          }}
        />
      </Box>
      {!log && <Text dimColor>{logError ?? 'Reading token_log.csv…'}</Text>}
      {log && (
        <Text dimColor>
          {log.runs} runs logged · {compact(log.tokens)} tokens{log.unlogged ? ` · ${log.unlogged} without a count` : ''}
        </Text>
      )}
      {showLog && log && (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            {log.projects.slice(0, MAX_PROJECTS).map(p => (
              <Box key={`proj-${p.project}`} flexDirection="row" justifyContent="space-between">
                <Text>{p.project}</Text>
                <Text dimColor>
                  {p.runs} runs · {compact(p.tokens)}
                </Text>
              </Box>
            ))}
            {log.projects.length > MAX_PROJECTS && <Text dimColor>and {log.projects.length - MAX_PROJECTS} more projects</Text>}
          </Box>
          <Box flexDirection="column">
            <Text dimColor>Latest runs</Text>
            {log.recent.map((r, i) => (
              <Box key={`run-${i}`} flexDirection="row" justifyContent="space-between">
                <Text>
                  {r.date.slice(5)} {r.task.replace('Workflow: ', '')}
                </Text>
                <Text dimColor>{r.tokens ? compact(r.tokens) : 'not logged'}</Text>
              </Box>
            ))}
          </Box>
          <Text dimColor>Kept in {log.path.replace(/^\/Users\/[^/]+/, '~')}; finished workflow runs from every project are added each minute.</Text>
          {logError !== null && <Text color="warning">{logError}</Text>}
        </Box>
      )}
    </Box>
  )

  const tokenBlock = () => {
    if (!tokens) return <Text dimColor>{tokenError ?? 'Counting tokens…'}</Text>
    const since = tokens.project.firstAt ? ` since ${day(tokens.project.firstAt, tz)}` : ''
    return (
      <Box flexDirection="column">
        <Text bold dimColor>
          TOKENS
        </Text>
        <Box flexDirection="row" justifyContent="space-between">
          <Text>This session</Text>
          <Text bold>{compact(tokens.session.total)}</Text>
        </Box>
        <Text dimColor>{breakdown(tokens.session)}</Text>
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            Project{since} · {tokens.sessions} {tokens.sessions === 1 ? 'session' : 'sessions'}
          </Text>
          <Text bold>{compact(tokens.project.total)}</Text>
        </Box>
        <Text dimColor>{breakdown(tokens.project)}</Text>
        {tokenError !== null && <Text color="warning">{tokenError}</Text>}
      </Box>
    )
  }

  // The red alert while the work is stopped waiting on the person: a pulsing bar and what it waits on.
  const alertPx = Math.max(160, Math.min(520, width * 8))
  const alertBlock = () =>
    raised ? (
      <Box flexDirection="column">
        {Svg ? (
          <Svg source={alertSvg(alertPx)} alt={`Red alert: ${alertWords(raised)}`} width={alertPx} height={ALERT_H} />
        ) : (
          <Text bold color="error">
            {alertText(t)}
          </Text>
        )}
        <Text bold color="error">
          {alertWords(raised)} · for {duration(Math.max(0, t - raised.since))}
        </Text>
      </Box>
    ) : null

  // The person's switches for it, remembered across sessions: the alert at all, and its sound.
  const alertSwitches = () => (
    <Box flexDirection="row" justifyContent="space-between">
      <Text dimColor>Red alert when Claude needs you</Text>
      <Box flexDirection="row" gap={1}>
        <Button
          key="alert-toggle"
          plain
          dimColor
          label={alertOn ? 'alert: on' : 'alert: off'}
          onPress={async () => {
            const next = !(await read($, isAlertOn))
            await update($, isAlertOn, () => next)
            await $.store.set(ALERT_KEY, next).catch(() => undefined)
            quietly(refreshAlert($))
          }}
        />
        <Button
          key="alert-sound-toggle"
          plain
          dimColor
          label={soundOn ? 'sound: on' : 'sound: off'}
          onPress={async () => {
            const next = !(await read($, isAlertSoundOn))
            await update($, isAlertSoundOn, () => next)
            await $.store.set(ALERT_SOUND_KEY, next).catch(() => undefined)
          }}
        />
      </Box>
    </Box>
  )

  // Where Claude and its helpers went. Each list is folded away behind its own button; `key` says which one it is.
  const whose = (id: string) => (id === MAIN ? 'Claude' : crew.find(a => a.id === id)?.label || went[id]?.label || 'a helper')
  const sourcesButton = (key: string, n: number) => {
    const isOpen = opened.includes(key)
    return (
      <Button
        key={`sources-${key}`}
        plain
        dimColor={!isOpen}
        label={`${isOpen ? 'hide sources' : 'sources'} (${n})`}
        onPress={async () => {
          await update($, openSources, list => (list.includes(key) ? list.filter(k => k !== key) : [...list, key]))
          if (!isOpen) quietly(scanSources($))
        }}
      />
    )
  }
  const sourceList = (key: string, id: string, owner: SourceOwner) => (
    <Box flexDirection="column" paddingLeft={1}>
      {groupsOf(owner).map(g => (
        <Box key={`${key}-${g.kind}`} flexDirection="column">
          <Text bold dimColor>
            {g.title} ({g.n})
          </Text>
          {g.items.map((item, i) => {
            const href = linkTo(item)
            return (
              <Text key={`${key}-${g.kind}-${i}`} wrap="wrap">
                • {href !== undefined ? <Link href={href} label={nameOfSource(item)} /> : nameOfSource(item)}
                <Text dimColor> {placeOf(item)}</Text>
              </Text>
            )
          })}
          {g.more > 0 && <Text dimColor>and {g.more} earlier</Text>}
        </Box>
      ))}
      <Button key={`copy-${key}`} plain dimColor label="copy this list" onPress={press => void $.ui.copy({ text: copyText(whose(id), owner), surface: press.surface }).catch(() => undefined)} />
    </Box>
  )
  // One line per person, each with its own button and list.
  const sourceRows = (prefix: string, ids: readonly string[]) =>
    ids.map(id => (
      <Box key={`${prefix}:${id}`} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text>{whose(id)}</Text>
          {sourcesButton(`${prefix}:${id}`, countOf(went[id]))}
        </Box>
        {opened.includes(`${prefix}:${id}`) && sourceList(`${prefix}:${id}`, id, went[id]!)}
      </Box>
    ))
  // Under a part: the list itself when it follows one helper, a line for each when it follows several.
  const partSources = (part: SchedulePart) => {
    const ids = ownersOf(part, crew, went)
    if (ids.length === 0) return null
    const key = `part:${part.id}`
    return (
      <Box flexDirection="column">
        {sourcesButton(key, ids.reduce((n, id) => n + countOf(went[id]), 0))}
        {opened.includes(key) && (ids.length === 1 ? sourceList(key, ids[0]!, went[ids[0]!]!) : <Box flexDirection="column" paddingLeft={1}>{sourceRows(key, ids)}</Box>)}
      </Box>
    )
  }
  const sourcesBlock = () => {
    const ids = everyone(went)
    const isAll = opened.includes(ALL_KEY)
    const most = MAX_FOOT + 1
    return (
      <Box flexDirection="column">
        <Text bold dimColor>
          SOURCES
        </Text>
        {ids.length === 0 && <Text dimColor>No web pages or files recorded in this chat yet.</Text>}
        {sourceRows('foot', isAll ? ids : ids.slice(0, most))}
        {ids.length > most && (
          <Button
            key="sources-all"
            plain
            dimColor
            label={isAll ? 'show fewer' : `show all ${ids.length}`}
            onPress={() => update($, openSources, list => (list.includes(ALL_KEY) ? list.filter(k => k !== ALL_KEY) : [...list, ALL_KEY]))}
          />
        )}
      </Box>
    )
  }

  const st = standing(s, t, atWork)
  if (!st) {
    // No parts: still say what is going on, since anything that runs gets a part by itself.
    const idle = atWork.leadTurn === 'working' ? "Claude's turn is under way; no part is on the schedule." : atWork.leadTurn === 'waiting' ? 'Waiting on you.' : atWork.agents + atWork.runs + atWork.jobs > 0 ? 'Agents or background jobs are at work; no part is on the schedule.' : 'Nothing is running in this session.'
    return (
      <Box flexDirection="column" gap={1}>
        {alertBlock()}
        <Text bold>{s.title}</Text>
        <Text color={atWork.leadTurn === 'waiting' ? 'warning' : undefined} dimColor={atWork.leadTurn !== 'waiting'}>
          {idle}
        </Text>
        <Text dimColor>Nothing scheduled yet. Claude fills this in with update_schedule when work starts.</Text>
        {sourcesBlock()}
        {tokenBlock()}
        {logBlock()}
        {alertSwitches()}
      </Box>
    )
  }

  const isDone = st.kind === 'done'
  const head = headline(st, t, tz)
  const done = s.parts.filter(p => p.status === 'done').length
  const finished = s.parts.filter(p => p.status === 'done' || p.status === 'failed').length
  // Parts that are working with no estimate (a part nothing works on is not one of them).
  const unknown = s.parts.filter(p => isUnknown(p) && st.windows.get(p.id)?.open === 'unknown').length
  const hasFinish = st.endLo !== undefined && st.endHi !== undefined
  // When the work started is a fact only once some part has started or begun to wait; until then the earliest start is just "now".
  const hasStarted = s.parts.some(p => p.startedAt !== undefined || p.blockedAt !== undefined)
  // The bar walks toward the estimated finish, so it is drawn only while there is one (or all is done).
  const mid = hasFinish ? (st.endLo! + st.endHi!) / 2 : t
  const total = isDone ? 1 : hasFinish ? Math.min(0.97, Math.max(0, (t - st.start) / Math.max(mid - st.start, MIN))) : finished / s.parts.length
  // How many more answers the person is likely to have to give, and where that number is from.
  const answersLine = count && !isDone ? `${answersText(count)} (${count.basis})` : undefined
  const headColor = head.tone === 'done' ? 'success' : head.tone === 'wait' ? 'warning' : head.tone === 'idle' ? undefined : 'claude'

  // A part with no estimate yet, or one past its estimate: a working stripe, never a fill that claims progress.
  const working = (cells: number, isLate = false) =>
    Svg ? (
      <Svg source={stripeSvg(cells * CELL_PX, STRIPE_H, isLate ? '#d29922' : undefined)} alt={isLate ? 'running past its estimate' : 'working, no estimate yet'} width={Math.max(16, cells * CELL_PX)} height={STRIPE_H} />
    ) : (
      <Text mono color={isLate ? 'warning' : 'subtle'}>
        {stripeText(cells, t)}
      </Text>
    )

  const overallBar = () => {
    // Waiting, blocked or idle: nothing walks. A still bar shows the share of parts finished.
    if (!isDone && st.kind !== 'running') return bar(total, 'inactive')
    // Running with no estimate at all: a working stripe.
    if (!isDone && !hasFinish) return working(width)
    if (!Svg) return bar(total, isDone ? 'success' : 'claude')
    const px = Math.max(160, Math.min(520, width * 8))
    const seed = seedOf(s.title)
    const gag = pusherAt(t, seed)
    return (
      <Box flexDirection="column">
        <Svg
          source={walkerSvg(px, total, isDone, isDone ? '#3fb950' : '#d97757', costumeOf(holiday, s.title), t, seed, gag)}
          alt={isDone ? 'All done; the sprite takes a bow at the end of the bar' : `${Math.round(total * 100)}% of the way to the estimated finish; he's ${gag.caption}`}
          width={px}
          height={WALKER_H}
        />
        {!isDone && <Text dimColor>He's {gag.caption}.</Text>}
      </Box>
    )
  }

  // A long schedule draws its first rows and folds the rest into one line.
  const { rows, folded } = rowsToDraw(s.parts)
  const partBar = Math.max(8, width - (Svg ? 5 : 8))
  const nameOf = (id: string) => s.parts.find(p => p.id === id)?.name

  return (
    <Box flexDirection="column" gap={1}>
      {alertBlock()}
      <Box flexDirection="column">
        <Text bold>{s.title}</Text>
        <Text bold={head.tone === 'idle'} color={headColor}>
          {head.text}
        </Text>
        {st.kind !== 'idle' && <Text dimColor>{nowText(st)}</Text>}
        {head.notes.map((note, i) => (
          <Text key={`note-${i}`} dimColor>
            {note}
          </Text>
        ))}
        {answersLine !== undefined && <Text dimColor={!count?.isWaiting} color={count?.isWaiting ? 'warning' : undefined}>{answersLine}</Text>}
        {overallBar()}
        <Text dimColor>
          {done} of {s.parts.length} parts done · {hasStarted ? `started ${clock(st.start, tz)}` : 'not started'}
          {unknown > 0 ? ` · ${unknownText(unknown)}` : ''}
        </Text>
      </Box>
      {rows.map(({ part, index }) => {
        const w = st.windows.get(part.id) ?? { startLo: t, startHi: t, endLo: t, endHi: t }
        const over = isOver(part, t)
        const isStuck = w.open === 'stalled'
        // Paused on an open question, or a job left up in the background: not work in progress either, but nothing is wrong.
        const isStill = w.open === 'paused' || w.open === 'up'
        // Where its time came from, or why it shows none.
        const source = sourceText(part, t, w)
        const right = rightText(part, t, tz, w, nameOf)
        // The name and its status share a line only when both fit; otherwise the status goes under the name.
        const fits = part.name.length + right.length + 1 <= partBar
        // No bar for a wait or for a part nothing works on: a bar would read as progress.
        const partLine = part.status === 'blocked' || isStuck || isStill ? null : isUnknown(part) ? working(partBar) : over ? working(partBar, true) : bar(fill(part, t), COLOR[part.status], partBar)
        return (
          <Box key={`part-${index}`} flexDirection="row" gap={1} alignItems="flex-start">
            {sprite(part, index)}
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Box flexDirection={fits ? 'row' : 'column'} justifyContent={fits ? 'space-between' : undefined}>
                <Text bold color={isStuck ? 'warning' : isStill ? 'inactive' : COLOR[part.status]}>
                  {part.name}
                </Text>
                <Text dimColor={!over && !isStuck} color={over || isStuck ? 'warning' : undefined}>
                  {right}
                </Text>
              </Box>
              {partLine}
              {part.detail !== undefined && <Text dimColor>{part.detail}</Text>}
              {part.progress !== undefined && (
                <Text dimColor>
                  {part.pinned ? '' : 'auto · '}
                  {part.progress}
                </Text>
              )}
              {source !== undefined && <Text dimColor>{source}</Text>}
              {partSources(part)}
            </Box>
          </Box>
        )
      })}
      {folded.length > 0 && <Text dimColor>{foldedText(folded)}</Text>}
      {sourcesBlock()}
      {tokenBlock()}
      {logBlock()}
      {alertSwitches()}
      <Text dimColor>
        Schedule updated {duration(t - s.updatedAt)} ago{tokens ? ` · tokens counted ${duration(t - tokens.checkedAt)} ago` : ''}
      </Text>
    </Box>
  )
}
