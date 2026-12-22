import type { AeroChatLoop, AeroLoopAction } from '../../../shared/aero/aero-chat-loop'
import { readAeroLoopSignal } from './aero-loop-signal'

const MINUTE_MS = 60_000
/** Past the reset, so the chat's own usage-limit continuation, when on, goes first. */
const LIMIT_SLACK_MS = 2 * MINUTE_MS
const MAX_IDLE_MINUTES = 15
const BUDGET_RECHECK_MS = 5 * MINUTE_MS
const MAX_BACKOFF_MINUTES = 10
const MAX_ERRORS = 8
/** The host refuses an unseen operation id after a day; a fresh one is needed before that. */
const OPERATION_LIFE_MS = 23 * 60 * MINUTE_MS

export type AeroLoopTurn = {
  id: string
  end: 'success' | 'failure' | 'cancelled' | 'cut'
  reply: string
  /** Set when a usage limit cut it. */
  limit: { resetsAt: number | null } | null
}

/** The chat as the host's own records show it now. */
export type AeroLoopChatView = {
  closed: boolean
  /** Nothing runs, waits in the queue or asks the user. */
  idle: boolean
  /** Where the loop's current message is; `unsent` when the chat holds no trace of it, `kept` when
   *  an app restart left it waiting in the queue. */
  message: 'unsent' | 'kept' | 'held' | 'delivered' | 'withdrawn' | 'refused' | 'lost'
  /** The turn that answered the loop's current message, when the chat's records name it. */
  answeredBy: string | null
  /** Every turn that ended since the loop's last judged one, oldest first. */
  turns: readonly AeroLoopTurn[]
  /** When a person last pressed Stop, whether or not a turn had opened. */
  stoppedAt: number | null
}

export type AeroLoopStepEnv = {
  now: number
  mintOperationId: () => string
}

const held = (loop: AeroChatLoop, paused: AeroChatLoop['paused']): AeroChatLoop => ({
  ...loop,
  paused,
  phase: { kind: 'waiting', why: 'held', until: 0 }
})

export function aeroLoopAfterError(loop: AeroChatLoop, now: number): AeroChatLoop {
  const errorStreak = loop.errorStreak + 1
  if (errorStreak >= MAX_ERRORS) {
    return { ...held(loop, 'errors'), errorStreak }
  }
  const minutes = Math.min(2 ** (errorStreak - 1), MAX_BACKOFF_MINUTES)
  return {
    ...loop,
    errorStreak,
    phase: { kind: 'waiting', why: 'error', until: now + minutes * MINUTE_MS }
  }
}

function nextTurn(loop: AeroChatLoop, env: AeroLoopStepEnv, retry: boolean): AeroChatLoop {
  if (!retry && loop.turn >= loop.max) {
    return { ...loop, phase: { kind: 'ended', why: 'cap' } }
  }
  const again = retry && loop.turn > 0
  return {
    ...loop,
    turn: again ? loop.turn : loop.turn + 1,
    phase: { kind: 'turn', operationId: env.mintOperationId(), sent: false, retry: again }
  }
}

/** Sends the next message as soon as the chat is free. */
const READY: AeroChatLoop['phase'] = { kind: 'waiting', why: 'idle', until: 0 }

/** What an ended turn means, whosever message it answered: the user may have steered. */
function judge(
  loop: AeroChatLoop,
  turn: AeroLoopTurn,
  view: AeroLoopChatView,
  env: AeroLoopStepEnv
): AeroChatLoop {
  const seen = { ...loop, seenTurn: turn.id }
  if (turn.limit) {
    const { resetsAt } = turn.limit
    // A limit with no reset ahead would retry every minute for ever; the error backoff gives up.
    return resetsAt === null || resetsAt <= env.now
      ? aeroLoopAfterError(seen, env.now)
      : { ...seen, phase: { kind: 'waiting', why: 'limit', until: resetsAt + LIMIT_SLACK_MS } }
  }
  // The chat was busy with it when the loop was made.
  if (loop.turn === 0) {
    return seen
  }
  if (turn.end !== 'success') {
    return aeroLoopAfterError(seen, env.now)
  }
  const signal = readAeroLoopSignal(turn.reply)
  if (signal.kind === 'none' && loop.phase.kind === 'waiting' && loop.phase.why === 'idle') {
    return seen
  }
  const clean = {
    ...seen,
    errorStreak: 0,
    ...(turn.id === view.answeredBy ? { handoff: undefined } : {})
  }
  if (signal.kind === 'wait' && loop.turn < loop.max) {
    const minutes = signal.minutes ?? Math.min(2 ** loop.idleStreak, MAX_IDLE_MINUTES)
    return {
      ...clean,
      idleStreak: loop.idleStreak + 1,
      phase: { kind: 'waiting', why: 'idle', until: env.now + minutes * MINUTE_MS }
    }
  }
  return { ...clean, idleStreak: 0, phase: READY }
}

export const aeroLoopNewStop = (loop: AeroChatLoop, view: AeroLoopChatView): boolean =>
  view.stoppedAt !== null && view.stoppedAt > loop.stopHandledAt

/** A Stop or the done signal counts at once, whatever still runs or waits in the chat. */
function finish(loop: AeroChatLoop, view: AeroLoopChatView): AeroChatLoop | null {
  const sending = loop.phase.kind === 'turn'
  const queued = sending && (view.message === 'held' || view.message === 'kept')
  // A message still in the queue runs anyway: the loop ends once it has gone.
  const done =
    loop.turn > 0 && !queued
      ? view.turns.find(
          (turn) => turn.end === 'success' && readAeroLoopSignal(turn.reply).kind === 'stop'
        )
      : undefined
  if (done) {
    return {
      ...loop,
      seenTurn: done.id,
      errorStreak: 0,
      phase: { kind: 'ended', why: 'done' }
    }
  }
  const stopped = view.turns.findLast((turn) => turn.end === 'cancelled')
  // With no Stop behind it, a message still on its way to another agent may have cut the turn.
  if (aeroLoopNewStop(loop, view) || (stopped && view.idle)) {
    const seen = stopped ? { ...loop, seenTurn: stopped.id } : loop
    // Forgetting a message the chat still holds would send it twice; a wait cut no turn of its own.
    return queued || !sending ? { ...seen, paused: 'stopped' } : held(seen, 'stopped')
  }
  return sending && view.message === 'withdrawn' ? held(loop, 'stopped') : null
}

/** One transition from fresh chat state; the same object back means nothing changes now. */
export function stepAeroLoop(
  loop: AeroChatLoop,
  view: AeroLoopChatView,
  env: AeroLoopStepEnv
): AeroChatLoop {
  const { phase } = loop
  if (loop.paused || phase.kind === 'ended' || phase.kind === 'rotating') {
    return loop
  }
  if (view.closed) {
    return { ...loop, paused: 'closed' }
  }
  const finished = finish(loop, view)
  if (finished || !view.idle) {
    return finished ?? loop
  }
  const judged = (): AeroChatLoop =>
    view.turns.reduce((current, turn) => judge(current, turn, view, env), loop)
  if (phase.kind === 'waiting') {
    return view.turns.length > 0
      ? judged()
      : env.now >= phase.until
        ? nextTurn(loop, env, phase.why === 'budget' ? phase.retry === true : phase.why !== 'idle')
        : loop
  }
  switch (view.message) {
    case 'unsent':
      // The host took it and it is gone: the user removed it from the queue.
      if (phase.sent) {
        return held(loop, 'removed')
      }
      return env.now - Number(phase.operationId.slice(0, 13)) > OPERATION_LIFE_MS
        ? { ...loop, phase: { ...phase, operationId: env.mintOperationId() } }
        : loop
    case 'refused':
    case 'lost':
      return view.turns.length > 0 ? judged() : aeroLoopAfterError(loop, env.now)
    case 'delivered':
      return judged()
    case 'kept':
    case 'held':
    case 'withdrawn':
      return loop
  }
}

/** A raised budget or a new day lets it go on, so it looks again soon. */
export function aeroLoopOverBudget(loop: AeroChatLoop, retry: boolean, now: number): AeroChatLoop {
  return {
    ...loop,
    phase: { kind: 'waiting', why: 'budget', until: now + BUDGET_RECHECK_MS, retry }
  }
}

/** The global Stop ended the loop's message with its turn; Resume repeats that turn. */
export function aeroLoopGloballyStopped(loop: AeroChatLoop): AeroChatLoop {
  const paused = loop.paused ?? 'global-stop'
  return loop.phase.kind === 'turn' ? held(loop, paused) : { ...loop, paused }
}

/** The work a phase asks of the chat, each safe to repeat under the phase's operation id. */
export function aeroLoopEffect(
  loop: AeroChatLoop,
  view: AeroLoopChatView,
  resumed: boolean
): 'send' | 'release' | 'rotate' | null {
  if (loop.paused || view.closed || !view.idle) {
    return null
  }
  if (loop.phase.kind === 'rotating') {
    return 'rotate'
  }
  if (loop.phase.kind !== 'turn') {
    return null
  }
  // The Stop that paused the loop holds its queued message too; Resume lets it go once.
  if (view.message === 'kept' || (resumed && view.message === 'held')) {
    return 'release'
  }
  return !loop.phase.sent && view.message === 'unsent' ? 'send' : null
}

export function actOnAeroLoop(
  loop: AeroChatLoop,
  action: AeroLoopAction,
  now: number
): AeroChatLoop | null {
  const { phase } = loop
  if (action === 'stop') {
    return null
  }
  if (phase.kind === 'ended') {
    return loop
  }
  if (action === 'pause') {
    return loop.paused ? loop : { ...loop, paused: 'user' }
  }
  const awake = loop.paused ? { ...loop, paused: null, errorStreak: 0, stopHandledAt: now } : loop
  return action === 'now' && phase.kind === 'waiting'
    ? { ...awake, stopHandledAt: now, phase: { ...phase, until: 0 } }
    : awake
}

/** Clears the chat before the message `next` was about to send. */
export function aeroLoopRotating(next: AeroChatLoop, handoff: string): AeroChatLoop {
  return next.phase.kind !== 'turn'
    ? next
    : {
        ...next,
        phase: {
          kind: 'rotating',
          operationId: next.phase.operationId,
          retry: next.phase.retry,
          handoff
        }
      }
}

/** A refused clear leaves the chat whole, so the message goes without the handoff. */
export function aeroLoopRotated(
  loop: AeroChatLoop,
  cleared: boolean,
  operationId: string
): AeroChatLoop {
  const { phase } = loop
  return phase.kind !== 'rotating'
    ? loop
    : {
        ...loop,
        ...(cleared ? { handoff: phase.handoff } : {}),
        phase: { kind: 'turn', operationId, sent: false, retry: phase.retry }
      }
}
