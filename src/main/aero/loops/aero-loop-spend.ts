import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { AeroAutonomyPause } from '../autonomy/aero-autonomy-runtime'
import {
  assertAeroSpendAllowed,
  beforeAeroSpendDecision,
  recordAeroSpend
} from '../autonomy/aero-spend-ledger'
import { AeroClaudeCostMeter } from './aero-claude-cost-meter'

/** A turn runs for hours; a restart loses at most this much of what it spent. */
const RECORD_MS = 5_000

let turnOf: (sessionId: string) => string | null = () => null
const meters = new Map<string, { loopId: string; meter: AeroClaudeCostMeter }>()
/** Dollars per loop that are not on disk yet. */
const unwritten = new Map<string, number>()
let writing: Promise<void> = Promise.resolve()
let timer: ReturnType<typeof setTimeout> | null = null

const dataDirectory = (): string => getAppEnvironment().getPath('userData')

/** Writes every loop's spend, after any write still going; what fails stays for the next call. */
function writeSpend(): Promise<void> {
  const run = writing.then(async () => {
    for (const [key, usd] of unwritten) {
      await recordAeroSpend(dataDirectory(), { surface: 'loop', key, usd })
      const since = (unwritten.get(key) ?? 0) - usd
      if (since > 0) {
        unwritten.set(key, since)
      } else {
        unwritten.delete(key)
      }
    }
  })
  writing = run.catch((error: unknown) =>
    console.error('[aero] Recording what a loop spent failed', error)
  )
  return run
}

function writeSoon(): void {
  if (timer || unwritten.size === 0) {
    return
  }
  timer = setTimeout(() => {
    void writeSpend()
      .catch(() => {})
      .then(() => {
        timer = null
        writeSoon()
      })
  }, RECORD_MS)
  timer.unref?.()
}

/** Names the loop whose own turn a chat is running, so the user's turns are never counted. */
export function trackAeroLoopTurns(read: (sessionId: string) => string | null): void {
  turnOf = read
  beforeAeroSpendDecision(writeSpend)
}

/** Every Claude frame passes here; a chat without a loop costs one lookup. */
export function observeAeroLoopSpend(sessionId: string, frame: Record<string, unknown>): void {
  const loopId = turnOf(sessionId)
  if (!loopId) {
    return
  }
  let tracked = meters.get(sessionId)
  if (tracked?.loopId !== loopId) {
    tracked = { loopId, meter: new AeroClaudeCostMeter() }
    meters.set(sessionId, tracked)
  }
  const usd = tracked.meter.observe(frame)
  if (usd > 0) {
    unwritten.set(loopId, (unwritten.get(loopId) ?? 0) + usd)
    writeSoon()
  }
}

/** Whether the dollar budgets hold back the loop's next message. Rejects when they cannot be read. */
export async function isAeroLoopOverBudget(loopId: string): Promise<boolean> {
  try {
    await assertAeroSpendAllowed(dataDirectory(), { surface: 'loop', key: loopId })
    return false
  } catch (error) {
    if (error instanceof AeroAutonomyPause) {
      return true
    }
    throw error
  }
}
