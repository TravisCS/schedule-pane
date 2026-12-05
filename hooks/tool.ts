// The model's tool, update_schedule: what it tells the model, its input schema, and the answer
// to a call (the schedule's summary, parts likely forgotten, and how tracking is doing).
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { syncTracked } from './follow'
import { apply, readInput, summary } from './plan'
import { markTurn, scanAgents, scanLead, stateAnswers, trackingNote } from './scans'
import { INITIAL, messageOf, openPane } from './state'
import { followsAgents, overdue } from './track'

const schedule = atom({ plugin: 'eta-schedule', key: 'schedule' } as const, INITIAL.schedule)
const now = atom({ plugin: 'eta-schedule', key: 'now' } as const, INITIAL.now)
const answers = atom({ plugin: 'eta-schedule', key: 'answers' } as const, INITIAL.answers)
const activity = atom({ plugin: 'eta-schedule', key: 'activity' } as const, INITIAL.activity)

export const DESCRIPTION = [
  'Updates the Schedule pane beside the chat: the parts of the work in progress, each with a status, a time estimate and a bar that fills as time passes, plus an estimated finish. The person relies on it to know what is going on, so it must only say what is true: the pane shows a finish time only while work is really running, and labels every time as an estimate with its source (your guess, or measured from finished agents).',
  'Parts are upserted by id. A new part of work needs id, name and estimateMinutes (estimateMaxMinutes for a range): your honest guess of the working time, shown as "Claude\'s guess". Setting status "running" stamps its start time (startedMinutesAgo overrides it, for work that began earlier); "done" or "failed" stamps its finish. Mark a part running only while something is working on it, and close it when it ends: a part left running after your turn ends, with no agent, workflow run or background job at work, is shown as "nothing working on it" (while a question of yours is open it is shown as paused, with no end time). An estimate of 0 counts as no estimate.',
  'NEVER guess the person\'s time. A step that is the person\'s own to do (a task by hand, an approval, a decision, a file to send) takes `waitingOn` with a few words on what they have to do, e.g. waitingOn: "you to run the trial by hand", and no estimate: it shows "waiting on you" and how long it has waited, never a countdown, and the heading says "Waiting on you" with no finish time until you set it done. An estimate sent with waitingOn is dropped, and tracking does not move the part while it waits. waitingOn: null takes it back. Use plain status "blocked" (no estimate needed either) only for a part held up by something that is neither the person nor work here; it too shows no finish time, and an estimate on it is not counted (the heading then gives only the other work after it).',
  'A pending part with `after` (ids it waits for) is projected to start when those end, so the finish follows the critical path. Give every pending part its `after`: one with nothing running ahead of it is shown as "not started", with no start time. Work that comes after the person\'s step lists that step in `after`; the heading then says about how much work is left after it.',
  'Send utcOffsetMinutes (e.g. -420 for PDT) once so clock times are local. replace: true starts a new schedule; remove drops parts by id.',
  'Give a part `track` to let it update by itself: track.agents takes label patterns for agents and Workflow agents (their `label`, e.g. ["apply:*"] or ["scroll-tests"]); the part turns running when the first one starts, shows "3 of 6 agents done", and turns done (or failed) when they all end. Only agents that started at most 30 minutes before the part was set up count (track.sinceMinutesAgo widens that for work that began earlier), so an earlier run with the same labels never moves it. track.runId follows every agent of one workflow run and ends only when the run ends. track.plan takes a piece of a task-list step\'s text; the step\'s in_progress and completed move the part. A part you set to done or failed by hand stays that way; track: null stops tracking.',
  'Your own task list shows by itself as the part "lead" (its current step, step i of n) and each background shell job as "bg-<id>", read from the session transcript every 15 seconds. A background job still up 30 minutes after your turn ended is taken as a server: it is shown as still up and not counted as work.',
  'Every workflow run and every helper agent that no part follows gets a part by itself (id "run-<runId>" or "agent-<agentId>"), named from the run\'s description and closed when it ends; finished ones leave after 2 hours. Update those ids to rename or re-estimate them; you do not need to add parts for them. A run\'s own part leaves once a part of yours follows its agents.',
  'Those parts take their estimates from how long finished agents took (this run\'s first, then earlier agents with the same label prefix, then any earlier ones). The lead part says how much working time is left, from the number of steps left, how long your earlier task lists took, and how long this list has already run; time spent waiting on the person is not counted, and while you wait on them the part says so and its clock stands still. An estimate you give one of these parts stands from then on.',
  'Send answersNeeded with how many more answers, decisions or actions you expect to need from the person before the work on the schedule is finished (0 for none): the pane shows it and counts it down as they answer. Send it when work starts and again when your count changes; without it the pane shows an estimate from earlier tasks, and null takes your count back.',
  'Call it when work starts, for parts nothing tracks, and when an estimate changes. The schedule is the lead\'s: a call from a helper or a workflow agent is refused.',
].join(' ')

/** The answer to a call made from inside a helper's or a workflow agent's loop. */
export const HELPER_REFUSAL = 'update_schedule: the schedule belongs to the lead, so a helper cannot change it. Put your progress in your answer instead; the pane already follows your work.'

export const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Heading of the schedule.' },
    utcOffsetMinutes: { type: 'number', description: 'Local time zone offset from UTC in minutes (PDT is -420).' },
    replace: { type: 'boolean', description: 'Drop every existing part before applying these.' },
    answersNeeded: { type: ['number', 'null'], description: 'How many more answers, decisions or actions you expect to need from the person before this work is finished (0 for none). Shown on the pane and counted down as they answer; null takes your count back.' },
    remove: { type: 'array', items: { type: 'string' }, description: 'Ids of parts to drop.' },
    parts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'running', 'done', 'failed', 'blocked'], description: 'blocked: held up, no finish time shown. For a step that is the person\'s own, send waitingOn instead (it sets blocked by itself).' },
          waitingOn: { type: ['string', 'boolean', 'null'], description: 'What the person has to do, in a few words ("you to approve the plan"), or true. Makes the part the person\'s own step: no estimate needed or kept, shows "waiting on you" and how long, never a finish time. null takes it back.' },
          detail: { type: 'string', description: 'One line on what it is doing now; empty string clears it.' },
          estimateMinutes: { type: 'number', description: 'Your estimate of the working time in minutes (low end of a range). Never the person\'s time: leave it out with waitingOn.' },
          estimateMaxMinutes: { type: 'number', description: 'High end of the estimate in minutes.' },
          after: { type: 'array', items: { type: 'string' }, description: 'Ids of parts this one waits for.' },
          startedMinutesAgo: { type: 'number', description: 'When it started, for work already under way; on a waiting or blocked part, how long it has waited already (that wait is never counted as working time).' },
          track: {
            type: ['object', 'null'],
            description: 'Lets the part update by itself; null stops it.',
            properties: {
              agents: { type: 'array', items: { type: 'string' }, description: 'Agent or Workflow-agent label patterns (* and ?), e.g. ["review2:*"].' },
              plan: { type: 'string', description: 'A piece of a task-list step\'s text to follow.' },
              runId: { type: 'string', description: 'A workflow run id (wf_...): every agent of that run; done when the run ends.' },
              sinceMinutesAgo: { type: 'number', description: 'Count label-pattern agents that started up to this many minutes ago (default 30).' },
            },
          },
        },
        required: ['id'],
      },
    },
  },
}

/** Answers one call: applies it, brings tracking up to date, opens the pane, and sums it up. */
export async function answerUpdate($: EngineInterface, raw: Record<string, unknown>): Promise<{ result: string } | { deny: string }> {
  // A subagent's call carries its loop's agentId; the lead's (the main loop's) carries none.
  if (typeof raw.agentId === 'string' && raw.agentId !== '') return { deny: HELPER_REFUSAL }
  const t = await $.clock.now()
  // A call of the lead's own: its turn is under way.
  markTurn('working', t)
  let followsNew = false
  let given: ReturnType<typeof readInput> = {}
  try {
    given = readInput(raw)
    // Checked before writing, so a bad part leaves the pane as it was.
    apply(await read($, schedule), given, t)
    await update($, schedule, prev => apply(prev, given, t))
    followsNew = (given.parts ?? []).some(p => followsAgents(p.track ?? undefined))
  } catch (err) {
    return { deny: `update_schedule: ${messageOf(err)}` }
  }
  await update($, now, () => t).catch(() => undefined)
  // The schedule is written. What follows only freshens it, and a failure there is noted in the reply.
  let behind = ''
  try {
    // A quick look at the transcript (only the lines since the last look), so the lead's task
    // list and background jobs are current in this reply and on the pane.
    await scanLead($)
    // The lead's own count of answers, set once the look knows the task under way and how many answers came so far.
    if (given.answersNeeded !== undefined) await stateAnswers($, given.answersNeeded)
    // Tracked parts take their state from what runs now; a newly tracked part may follow
    // agents that started before the mod saw them, so the journals are read too.
    await syncTracked($)
    if (followsNew) await scanAgents($)
  } catch (err) {
    behind = ` (Tracking could not catch up just now: ${messageOf(err)}.)`
  }
  const next = await read($, schedule)
  const notDrawn = await openPane($)
  // Parts running past their estimate that nothing tracks are likely forgotten: say so.
  const late = overdue(next, t)
  const lateNote = late.length > 0 ? ` Running past the estimate with nothing tracking them (close or re-estimate them): ${late.map(p => p.id).join(', ')}.` : ''
  const tracking = await trackingNote($, next.utcOffsetMinutes).catch(() => 'Tracking: not known.')
  const surfaces = await $.session.surfaces().catch(() => [])
  const displays = ` Displays: ${surfaces.length > 0 ? surfaces.join(', ') : 'none'}.`
  const drawn = notDrawn === undefined ? '' : ` (The pane is open but not drawn on any surface right now: ${notDrawn}.)`
  const count = await read($, answers).catch(() => null)
  // This call is the lead's own, so its turn is under way, whatever was last heard.
  const at = await update($, activity, prev => (prev.leadTurn === 'working' ? prev : { ...prev, leadTurn: 'working' as const })).catch(() => ({ ...INITIAL.activity, leadTurn: 'working' as const }))
  // The person's time is not to be guessed: say so when an estimate came with waitingOn, or a part was blocked with one.
  const sent = given.parts ?? []
  const dropped = sent.filter(p => typeof p.waitingOn === 'string' && (p.estimateMinutes !== undefined || p.estimateMaxMinutes !== undefined)).map(p => p.id)
  const droppedNote = dropped.length > 0 ? ` The estimate sent with waitingOn was dropped (the person's time is never estimated): ${dropped.join(', ')}.` : ''
  const bare = sent.filter(p => p.status === 'blocked' && typeof p.waitingOn !== 'string' && next.parts.some(x => x.id === p.id && x.status === 'blocked' && x.waitingOn === undefined && !x.auto)).map(p => p.id)
  const bareNote = bare.length > 0 ? ` Blocked with no waitingOn (no finish time is shown and any estimate on it is not counted; if it waits on the person, send waitingOn with what they have to do): ${bare.join(', ')}.` : ''
  return { result: summary(next, t, count, at) + lateNote + droppedNote + bareNote + ` ${tracking}` + displays + drawn + behind }
}
