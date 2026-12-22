import type { AeroChatLoop, AeroLoopAction } from '../../../shared/aero/aero-chat-loop'
import { readAeroLoopSignal } from './aero-loop-signal'

const MINUTE_MS = 60_000
/** Past the reset, so the chat's own usage-limit continuation, when on, goes first. */
const LIMIT_SLACK_MS = 2 * MINUTE_MS
const MAX_IDLE_MINUTES = 15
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
  /** The newest turn, once it ended. */
  turn: AeroLoopTurn | null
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
  const turn = Math.max(1, retry ? loop.turn : loop.turn + 1)
  return {
    ...loop,
    turn,
    phase: { kind: 'turn', operationId: env.mintOperationId(), sent: false, retry }
  }
}

/** What the newest ended turn means, whosever message it answered: the user may have steered. */
function judge(loop: AeroChatLoop, turn: AeroLoopTurn, env: AeroLoopStepEnv): AeroChatLoop {
  const seen = { ...loop, seenTurn: turn.id }
  if (turn.end === 'cancelled') {
    return held(seen, 'stopped')
  }
  if (turn.limit) {
    const { resetsAt } = turn.limit
    // A limit with no reset ahead would retry every minute for ever; the error backoff gives up.
    return resetsAt === null || resetsAt <= env.now
      ? aeroLoopAfterError(seen, env.now)
      : { ...seen, phase: { kind: 'waiting', why: 'limit', until: resetsAt + LIMIT_SLACK_MS } }
  }
  if (turn.end !== 'success') {
    return aeroLoopAfterError(seen, env.now)
  }
  const signal = readAeroLoopSignal(turn.reply)
  const waitsOn =
    signal.kind === 'none' && loop.phase.kind === 'waiting' && loop.phase.why === 'idle'
  if (waitsOn) {
    return seen
  }
  const clean = { ...seen, errorStreak: 0 }
  if (signal.kind === 'stop') {
    return { ...clean, phase: { kind: 'ended', why: 'done' } }
  }
  if (signal.kind === 'wait' && loop.turn < loop.max) {
    const minutes = signal.minutes ?? Math.min(2 ** loop.idleStreak, MAX_IDLE_MINUTES)
    return {
      ...clean,
      idleStreak: loop.idleStreak + 1,
      phase: { kind: 'waiting', why: 'idle', until: env.now + minutes * MINUTE_MS }
    }
  }
  return nextTurn({ ...clean, idleStreak: 0 }, env, false)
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
  if (!view.idle) {
    return loop
  }
  const fresh = view.turn && view.turn.id !== loop.seenTurn ? view.turn : null
  if (phase.kind === 'waiting') {
    if (fresh) {
      return judge(loop, fresh, env)
    }
    return env.now >= phase.until ? nextTurn(loop, env, phase.why !== 'idle') : loop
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
    case 'kept':
    case 'held':
      return loop
    case 'withdrawn':
      return held(fresh ? { ...loop, seenTurn: fresh.id } : loop, 'stopped')
    case 'refused':
    case 'lost':
      return fresh ? judge(loop, fresh, env) : aeroLoopAfterError(loop, env.now)
    case 'delivered':
      return fresh ? judge(loop, fresh, env) : loop
  }
}

/** The work a phase asks of the chat, each safe to repeat under the phase's operation id. */
export function aeroLoopEffect(
  loop: AeroChatLoop,
  view: AeroLoopChatView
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
  if (view.message === 'kept') {
    return 'release'
  }
  return !loop.phase.sent && view.message === 'unsent' ? 'send' : null
}

export function actOnAeroLoop(loop: AeroChatLoop, action: AeroLoopAction): AeroChatLoop | null {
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
  const awake = loop.paused ? { ...loop, paused: null, errorStreak: 0 } : loop
  return action === 'now' && phase.kind === 'waiting'
    ? { ...awake, phase: { ...phase, until: 0 } }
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
        phase: {
          kind: 'turn',
          operationId,
          sent: false,
          retry: phase.retry,
          ...(cleared ? { handoff: phase.handoff } : {})
        }
      }
}
