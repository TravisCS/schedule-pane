export type ScheduleStatus = 'pending' | 'running' | 'done' | 'failed' | 'blocked'

export type SchedulePart = {
  id: string
  name: string
  status: ScheduleStatus
  detail?: string
  /** Low end of the estimate, in minutes. */
  estimateMin: number
  /** High end of the estimate, in minutes; equals estimateMin when there is no range. */
  estimateMax: number
  /** Ids of parts this one waits for; a pending part is projected to start when they end. */
  after: string[]
  startedAt?: number
  finishedAt?: number
  /** What keeps this part up to date by itself (see PartTrack). */
  track?: PartTrack
  /** True once the lead set the status to done or failed by hand: tracking leaves it alone. */
  pinned?: boolean
  /** Set by tracking: a short count such as "3 of 6 agents done". */
  progress?: string
  /** Set by tracking: the share of tracked agents that finished, 0 to 1. */
  progressFrac?: number
  /** True for a part the mod made by itself (a workflow run, a helper agent, the lead's own work). */
  auto?: boolean
  /** True once the lead gave a part the mod made an estimate: the mod keeps it from then on. */
  isEstimateSet?: boolean
  /** Set by the estimator on a part the mod made: where its estimate came from (see estimate.ts). */
  eta?: PartEta
  /**
   * Set while the part waits on the person: what it waits for, in a few words ("you", "your answer",
   * "you to run the trial by hand"). The lead's own part gets it from the transcript, any other part
   * from update_schedule's waitingOn. Such a part is the person's own step: it has no estimate of
   * its own, no bar and no finish time, and no finish time is shown for the schedule while it waits.
   */
  waitingOn?: string
  /** When a blocked part (waiting on the person, or on anything else) began to wait. */
  blockedAt?: number
  /** True for a part that was given no estimate at all: no time is ever shown for it. */
  noEstimate?: boolean
  /**
   * True for a background job's part while the job is still up long after the lead's turn ended
   * (likely a server): it is not work toward the finish, so it counts no time and is not "running now".
   */
  isLeftUp?: boolean
}

/**
 * What is at work in this session right now, as far as the mod can tell: the lead's own turn
 * (heard live, and read from the transcript), agents, workflow runs still open and background
 * shell jobs. With the turn ended and none of the others, nothing in this session is working.
 */
export type Activity = {
  /** The lead's own turn: under way, stopped on the person (a question tool is open), ended, or not heard of yet. */
  leadTurn: 'working' | 'waiting' | 'ended' | 'unknown'
  agents: number
  runs: number
  /** Background jobs the lead is still waiting on (one left up long after the turn ended, likely a server, is not counted). */
  jobs: number
  /** When the open question was asked (leadTurn waiting): work marked running stands still from then. */
  waitFrom?: number
}

/**
 * Where the estimate of a part the mod made came from. Its estimateMin and estimateMax are
 * then the estimator's low and high ends, in minutes from the part's start.
 */
export type PartEta = {
  /** A few words on the source, shown under the part: "estimate from 4 finished agents in this run". */
  basis: string
  /** The expected length (the median) from the part's start, in minutes: the bar fills toward it. */
  midMin?: number
  /** True while there is nothing to estimate from: the bar is a working stripe, and no time is shown or counted for the part. */
  isUnknown?: boolean
  /** Between a run's stages: "next stage expected" (or "first stage expected" before any agent). */
  note?: string
  /**
   * The lead's part only: working minutes left (low end, expected and high end), and the share of
   * the expected working time already spent (0 to 1), which the bar shows. Time waiting on the
   * person is in neither.
   */
  leftMin?: number
  leftMid?: number
  leftMax?: number
  workedFrac?: number
}

/** One finished agent's duration, kept across sessions in the store (the newest MAX_HISTORY). */
export type HistoryEntry = {
  /** The agent's id, so an agent seen twice counts once. */
  id: string
  /** Its label before the first colon, trimmed and lower case ("gags" for "gags:dig"). */
  prefix: string
  /** A workflow agent or a helper (any other subagent). */
  kind: 'workflow' | 'helper'
  /** How long it ran, in milliseconds. */
  ms: number
  /** When it ended, in milliseconds since the epoch. */
  at: number
}

/**
 * How a part follows the work by itself. `agents`: glob patterns (`*`, `?`, any case)
 * matched against agent and workflow-agent labels, such as "apply:*"; the newest agent
 * per label counts, and only agents that started at or after `since`, so an earlier run's
 * agents with the same labels never count. `runId`: every agent of one workflow run, the
 * part ending only when the run itself ends. `agentIds`: those agents by id. `plan`: a
 * piece of a desktop task-list step's text; that step's in_progress and completed states
 * move the part.
 */
export type PartTrack = { agents?: string[]; plan?: string; runId?: string; agentIds?: string[]; since?: number }

/** A workflow run the mod knows of: from the Workflow call, the run's script or its end file. */
export type WorkflowRun = {
  runId: string
  /** The run's own one-line description, cut short, or its name. */
  name: string
  startedAt?: number
  /** Set once the run has ended (its end file exists). */
  endedAt?: number
  status?: 'running' | 'done' | 'failed'
  /** Its last agent activity, for a run with no end file yet. */
  lastAt?: number
  /** True when the end is a guess: no end file, and no activity for 30 minutes. */
  stale?: boolean
}

/** An agent the mod has seen start, from agent.spawn, turn.complete or the workflow journals. */
export type TrackedAgent = {
  id: string
  label: string
  /** The workflow run it belongs to, for workflow agents. */
  runId?: string
  status: 'running' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
  /**
   * True when its start or end is only a guess (the engine stopped listing it before its end
   * was heard, or the journal had no time): its length never feeds an estimate or the history.
   */
  isGuessed?: boolean
}

/** A shell job the lead ran in the background, from the session's transcript. */
export type BackgroundTask = {
  id: string
  label: string
  status: 'running' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
  /** How it ended, in the notification's word (completed, failed, killed, stopped). */
  how?: string
}

/**
 * A finished task list of the lead's, as the history keeps it across sessions: numbers only
 * (no step text). Lengths are working milliseconds: time waiting on the person is left out.
 */
export type ListRecord = {
  /** The session and when the list was set, so a list seen twice counts once. */
  id: string
  sid: string
  setAt: number
  /** When it ended (finished, or replaced by a new list). */
  at: number
  /** Its number of steps, and how many were already completed in the call that set it. */
  n: number
  nDoneAtSet: number
  /** The working length of each step a call completed, in order. */
  stepWork: number[]
  /** Its whole working length. */
  totalWork: number
  /** True when a new list replaced it before it finished. */
  isReplaced: boolean
  /** Working time on the step under way when it ended. */
  curWorkAtEnd: number
}

/** A finished task, for the count of answers: how many lists and steps it had and how often it needed the person. */
export type TaskRecord = {
  id: string
  sid: string
  /** When it ended (the next task began). */
  at: number
  lists: number
  steps: number
  /** Times the work stopped for an answer (a blocked wrap-up, a question tool). */
  needed: number
  /** Questions put at a turn's end that the work did not depend on. */
  optional: number
  scope?: string
}

/** How a source was used: a page opened, one that did not load, a search result not opened, a file read. */
export type SourceKind = 'open' | 'fail' | 'found' | 'file'

/** One page or file: `at` is its web address or path, `t` when it was last used. */
export type SourceItem = { kind: SourceKind; at: string; title?: string; t: number }

/** Where the lead (key 'main') or one helper (its id) went; `items` holds the newest of each kind, `counts` them all. */
export type SourceOwner = { label: string; last: number; counts: Partial<Record<SourceKind, number>>; items: SourceItem[] }

/** One step of the desktop app's task list, as its update_plan calls leave it. */
export type PlanStep = { content: string; status: 'pending' | 'in_progress' | 'completed' }

export type Schedule = {
  title: string
  /** Local time zone offset from UTC in minutes (PDT is -420), for clock times. */
  utcOffsetMinutes: number
  parts: SchedulePart[]
  updatedAt: number
}

/** Tokens Claude Code recorded, summed over assistant messages (each counted once). */
export type TokenTotals = {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  total: number
  messages: number
  /** ISO time of the earliest transcript entry. */
  firstAt?: string | null
}

export type UsageReport = {
  /** This session, its subagents and workflow agents included. */
  session: TokenTotals
  /** Every session of this project's folder since its first Claude Code session. */
  project: TokenTotals
  sessions: number
  checkedAt: number
}

/** The running token log (token_log.csv), summarised for the pane. */
export type TokenLogRow = { date: string; project: string; task: string; model: string; agents: number; tokens: number; minutes: string; notes: string }
export type TokenLogProject = { project: string; runs: number; tokens: number; agents: number; last: string }
export type TokenLog = { path: string; runs: number; tokens: number; unlogged: number; added: number; projects: TokenLogProject[]; recent: TokenLogRow[]; checkedAt: number }

/** The kept history of the lead's own work (the newest of each), for its estimates and the count of answers. */
export type LeadHistory = { lists: ListRecord[]; tasks: TaskRecord[] }

/**
 * How many more answers the person is likely to have to give before the task is done, for the
 * pane. `source` says where the number is from: the lead's own count (given through
 * update_schedule and counted down as answers arrive) or the estimate from earlier tasks.
 */
export type AnswersView = {
  more: number
  /** Answers the person has given so far in this task. */
  soFar: number
  source: 'lead' | 'history'
  /** What the estimate rests on, in a few words. */
  basis: string
  /** True while the work is waiting on the person right now. */
  isWaiting: boolean
}

/**
 * The lead's own count of answers still needed, as given through update_schedule: the count, how
 * many answers the person had given in the session by then (so it counts down), and when it was given
 * (a task that starts later is another task, and the count no longer stands).
 */
export type AnswersStated = { n: number; answeredThen: number; at: number }

/**
 * The red alert: the work is stopped waiting on the person. `since` is when the wait began;
 * `why` is a question tool that is open, a wrap-up that said the work waits on an answer, a
 * turn that ended with steps left, a permission prompt left unanswered, or a decision put to the
 * person at the end of a turn (see alert.ts).
 */
export type Alert = { since: number; why: 'question' | 'answer' | 'turn' | 'permission' | 'decision' }

declare module 'claude-code' {
  interface PluginState {
    'eta-schedule': {
      schedule: Schedule
      now: number
      usage: UsageReport | null
      usageError: string | null
      tokenLog: TokenLog | null
      tokenLogError: string | null
      isLogShown: boolean
      agents: TrackedAgent[]
      plan: PlanStep[]
      runs: WorkflowRun[]
      history: HistoryEntry[]
      leadHistory: LeadHistory
      answers: AnswersView | null
      answersStated: AnswersStated | null
      alert: Alert | null
      isAlertOn: boolean
      isAlertSoundOn: boolean
      activity: Activity
      sources: Record<string, SourceOwner>
      openSources: string[]
    }
  }
}
