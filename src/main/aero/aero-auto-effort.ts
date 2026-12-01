import {
  AERO_AUTO_EFFORT,
  AERO_AUTO_EFFORT_FALLBACK,
  aeroAutoJudgedLevel
} from '../../shared/aero/aero-auto-effort'
import {
  aeroEffortJudgePrompt,
  isAeroEffortFollowUp,
  parseAeroEffortJudgeAnswer
} from './aero-effort-judge-text'

/** The judge adds latency to every substantive prompt; past this it is not worth waiting. */
const JUDGE_TIMEOUT_MS = 6_000
const JUDGE_STRIKES = 3
const JUDGE_PAUSE_MS = 30 * 60_000

/** Raw judge output, or null when it could not answer. */
export type AeroEffortJudgeRun = (input: {
  sessionId: string
  prompt: string
  timeoutMs: number
  signal?: AbortSignal
}) => Promise<string | null>

/** Settles at the deadline or abort; a late run finishes (and kills its child) in the background. */
function withinDeadline(
  run: Promise<string | null>,
  timeoutMs: number,
  signal: AbortSignal | undefined
): Promise<string | null> {
  return new Promise((resolve) => {
    const settle = (value: string | null) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', aborted)
      resolve(value)
    }
    const aborted = () => settle(null)
    const timer = setTimeout(aborted, timeoutMs)
    signal?.addEventListener('abort', aborted, { once: true })
    run.then(settle, aborted)
  })
}

export function createAeroAutoEffort(deps: {
  run: AeroEffortJudgeRun
  /** The account a chat's judge bills, or undefined when the chat has no recorded launch. */
  account: (sessionId: string) => string | undefined
  now?: () => number
  timeoutMs?: number
}) {
  const now = deps.now ?? Date.now
  const timeoutMs = deps.timeoutMs ?? JUDGE_TIMEOUT_MS
  // In memory: after a restart the judge simply runs again.
  const picks = new Map<string, string>()
  const strikes = new Map<string, { failures: number; pausedUntil: number }>()

  const judge = async (
    sessionId: string,
    text: string,
    previous: string | undefined,
    signal: AbortSignal | undefined
  ): Promise<string | undefined> => {
    const account = deps.account(sessionId)
    const strike = account === undefined ? undefined : strikes.get(account)
    // No launch means unavailable, not failing: no strike.
    if (account === undefined || (strike && now() < strike.pausedUntil) || signal?.aborted) {
      return undefined
    }
    const prompt = aeroEffortJudgePrompt(text, previous)
    const raw = await withinDeadline(
      deps.run({ sessionId, prompt, timeoutMs, signal }).catch(() => null),
      timeoutMs,
      signal
    )
    if (signal?.aborted) {
      return undefined
    }
    const level = raw === null ? undefined : parseAeroEffortJudgeAnswer(raw)
    if (level) {
      strikes.delete(account)
      return level
    }
    // Re-read after the await: concurrent judges on one account must each count.
    const failures = (strikes.get(account)?.failures ?? 0) + 1
    strikes.set(
      account,
      failures >= JUDGE_STRIKES
        ? { failures: 0, pausedUntil: now() + JUDGE_PAUSE_MS }
        : { failures, pausedUntil: 0 }
    )
    return undefined
  }

  return {
    /** Auto judged for this new turn, or the kept pick for a follow-up (an empty text included). */
    async resolve(input: { sessionId: string; text: string; signal?: AbortSignal }) {
      const previous = picks.get(input.sessionId)
      const judged = isAeroEffortFollowUp(input.text)
        ? undefined
        : await judge(input.sessionId, input.text, previous, input.signal)
      const pick = judged ?? previous ?? AERO_AUTO_EFFORT_FALLBACK
      picks.set(input.sessionId, pick)
      return pick
    },
    /** Launch and resume have no prompt yet: the last pick, else the fallback. */
    concrete(sessionId: string, effort: string | undefined): string | undefined {
      return effort === AERO_AUTO_EFFORT
        ? (picks.get(sessionId) ?? AERO_AUTO_EFFORT_FALLBACK)
        : effort
    },
    /** What Auto runs this chat on, for display; nothing unless the saved choice is Auto. */
    shown(sessionId: string, saved: string | undefined): string | undefined {
      return saved === AERO_AUTO_EFFORT ? aeroAutoJudgedLevel(picks.get(sessionId)) : undefined
    },
    forget(sessionId: string): void {
      picks.delete(sessionId)
    }
  }
}
