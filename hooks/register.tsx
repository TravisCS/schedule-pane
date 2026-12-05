// The Schedule pane mod: the hooks it takes, and when the pane opens by itself. The work
// each hook hands off lives in:
//   tool.ts    the model's update_schedule tool
//   follow.ts  live tracking: agents, workflow runs, the desktop task list
//   scans.ts   timers and the host scans (tokens, token log, journals, transcript)
//   pane.tsx   the drawing
//   state.ts   shared names, the state's first values, the session the scans read
// The pure rules are in plan.ts (the schedule), track.ts and lead.ts (tracking).
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { ALERT_KEY, ALERT_SOUND_KEY } from './alert'
import { loadHistory, loadLeadHistory, noteAgentEnd, notePlanCall, noteSpawn, noteWorkflow, noteWrapUp } from './follow'
import { drawAlertBand, drawPane } from './pane'
import { dropPermissions, noteAnswered, notePermission, notePrompt, noteTurnEnd, noteWorking, startTimers } from './scans'
import { INITIAL, LOG_KEY, PANE, openPane, quietly, where } from './state'
import { DESCRIPTION, INPUT_SCHEMA, answerUpdate } from './tool'
import type { PlanCall } from './track'

const schedule = atom({ plugin: 'eta-schedule', key: 'schedule' } as const, INITIAL.schedule)
const now = atom({ plugin: 'eta-schedule', key: 'now' } as const, INITIAL.now)
const isLogShown = atom({ plugin: 'eta-schedule', key: 'isLogShown' } as const, INITIAL.isLogShown)
const alert = atom({ plugin: 'eta-schedule', key: 'alert' } as const, INITIAL.alert)
const isAlertOn = atom({ plugin: 'eta-schedule', key: 'isAlertOn' } as const, INITIAL.isAlertOn)
const isAlertSoundOn = atom({ plugin: 'eta-schedule', key: 'isAlertSoundOn' } as const, INITIAL.isAlertSoundOn)

// The pane opens by itself every time, empty schedule or not: when
// the session starts, on the person's message, when the app attaches to the session, and on every
// update. An open that answers the person's own input is drawn at any width; one made unasked waits
// undrawn on a narrow window or with no app attached, and draws once the app attaches. A pane the
// person closed stays closed for 20 minutes.
const QUIET_MS = 20 * 60_000
const shut = { at: -Infinity }

async function keepOpen($: EngineInterface): Promise<void> {
  const t = await $.clock.now()
  if (t - shut.at < QUIET_MS) return
  const panes = await $.ui.panes()
  if (panes.some(p => p.id === PANE && p.isPlaced)) return
  await openPane($)
}

/** Where a prompt comes from when it is not the person's own: it wakes the lead, it does not answer it. */
const NOT_PERSON: ReadonlySet<string> = new Set(['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'coordinator', 'observer', 'observer-activity'])

export const register: Register = on => {
  // Setting up: the command, the tool, the kept choices, then the timers and scans. Each step
  // stands alone, so one failure leaves the rest working.
  on('session.start', async ($, e, next) => {
    await $.command
      .register({ name: 'eta', description: 'Show the Schedule pane (ETA bars for the work in progress); "/eta clear" empties it' })
      .catch(() => undefined)
    await $.tool.register({ name: 'update_schedule', description: DESCRIPTION, inputSchema: INPUT_SCHEMA, isDeferred: false }).catch(() => undefined)
    const t0 = await $.clock.now()
    await update($, now, () => t0)
    const keptLog = await $.store.get(LOG_KEY).catch(() => undefined)
    if (typeof keptLog === 'boolean') await update($, isLogShown, () => keptLog)
    // The red alert and its sound, as the person left them.
    const keptAlert = await $.store.get(ALERT_KEY).catch(() => undefined)
    if (typeof keptAlert === 'boolean') await update($, isAlertOn, () => keptAlert)
    const keptSound = await $.store.get(ALERT_SOUND_KEY).catch(() => undefined)
    if (typeof keptSound === 'boolean') await update($, isAlertSoundOn, () => keptSound)
    where.cwd = e.cwd
    where.sessionId = await $.session.id().catch(() => undefined)
    // The finished agents' lengths, before any scan can learn more (estimates rest on them).
    await loadHistory($).catch(() => undefined)
    // The lead's own finished lists and tasks, for its estimate and the count of answers.
    await loadLeadHistory($).catch(() => undefined)
    startTimers($)
    quietly(keepOpen($))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', ($, e, next) => {
    quietly(keepOpen($))
    // The person answered: the lead is no longer waiting on them (see scans.ts). A slash command's own line is no
    // answer; a job's notice or another session's message wakes the lead but does not answer it.
    if (e.command === undefined) quietly(notePrompt($, e))
    return next(e)
  }).catch(($, e, next) => next(e))

  // The lead's own turn starting, whoever started it: it is at work, so it is not waiting (see scans.ts).
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) quietly(noteWorking($))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.attach', async ($, e, next) => {
    const ran = await next(e)
    quietly(keepOpen($))
    return ran
  }).catch(($, e, next) => next(e))

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') shut.at = await $.clock.now()
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'eta' }, async ($, e) => {
    const args = String((e as { args?: unknown }).args ?? '').trim()
    if (args === 'clear') {
      const t = await $.clock.now()
      await update($, schedule, prev => ({ ...prev, parts: [], updatedAt: t }))
      return { text: 'Schedule cleared.' }
    }
    const notDrawn = await openPane($)
    return { text: notDrawn === undefined ? 'Schedule pane opened.' : 'Schedule pane is open but no surface is drawing it right now.' }
  }).catch(($, e, next) => ({ text: `The /eta command failed: ${next.error.message ?? 'no reason given'}.` }))

  // Matchers are written out so the validator can read them. The schedule is the lead's: a
  // call from inside a helper's loop (agentId set) is refused (see answerUpdate).
  on('tool.call', { tool: 'mcp__eta-schedule__update_schedule' }, ($, e) => answerUpdate($, e as unknown as Record<string, unknown>)).catch(($, e, next) =>
    next.called ? next(e) : { deny: 'update_schedule could not finish; call it again to see the schedule as it stands.' },
  )

  // Tracking, live (see follow.ts): an agent starting, workflow agents included ...
  on('agent.spawn', async ($, e, next) => {
    const ran = await next(e)
    if (ran.agentId !== undefined) await noteSpawn($, ran.agentId, e.description || e.name || ran.agentId, e.workflow?.runId)
    return ran
  }).catch(($, e, next) => next(e))

  // ... and finishing: its loop's turn ends, with an error or interruption counted as failed.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) await noteAgentEnd($, e.agentId, e.reason === 'error' || e.reason === 'aborted' || e.isAborted ? 'failed' : 'done')
    // The lead's own turn ending: from here it waits, on the person unless something still works in the background.
    else {
      dropPermissions()
      quietly(noteTurnEnd($, e.reason === 'aborted' || e.isAborted === true))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A workflow run starting: its part goes up before its first agent spawns. A failure here
  // never reaches the model, which sees the Workflow call's own answer; the scan finds the run anyway.
  on('tool.call', { tool: 'Workflow' }, async ($, e, next) => {
    const ran = await next(e)
    await noteWorkflow($, e as unknown as Record<string, unknown>, ran).catch(() => undefined)
    return ran
  }).catch(($, e, next) => next(e))

  // The desktop task list: each update_plan call, and the wrap-up that checks it all off. Only
  // the lead's own (no agentId): a helper's list is not the lead's and moves no part.
  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) {
      await notePlanCall($, e as unknown as PlanCall)
      quietly(noteWorking($, true))
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) await noteWrapUp($)
    return ran
  }).catch(($, e, next) => next(e))

  // A question tool answered (the lead's own): its red alert goes now, not at the next tick.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) quietly(noteAnswered($))
    return ran
  }).catch(($, e, next) => next(e))
  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) quietly(noteAnswered($))
    return ran
  }).catch(($, e, next) => next(e))

  // A permission prompt stops the work on the person: up when the engine asks, down when the tool it was for ends or is refused.
  on('classic.PermissionRequest', ($, e, next) => {
    quietly(notePermission($, `${e.agent_id ?? ''}:${e.tool_name}`, true))
    return next(e)
  }).catch(($, e, next) => next(e))
  on('classic.PostToolUse', ($, e, next) => {
    quietly(notePermission($, `${e.agent_id ?? ''}:${e.tool_name}`, false))
    return next(e)
  }).catch(($, e, next) => next(e))
  on('classic.PostToolUseFailure', ($, e, next) => {
    quietly(notePermission($, `${e.agent_id ?? ''}:${e.tool_name}`, false))
    return next(e)
  }).catch(($, e, next) => next(e))
  on('classic.PermissionDenied', ($, e, next) => {
    quietly(notePermission($, `${e.agent_id ?? ''}:${e.tool_name}`, false))
    return next(e)
  }).catch(($, e, next) => next(e))

  // The red alert on the band above the prompt, over whatever else draws there; nothing of ours when there is no alert.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const raised = await read($, alert)
    if (!raised || e.props.hasSurvey) return next(e)
    return drawAlertBand($, e, raised, await next(e))
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: 'eta-schedule' }, ($, e) => drawPane($, e)).catch(($, e, next) => {
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>The Schedule pane could not draw just now: {next.error.message ?? 'no reason given'}.</Text>
  })
}
