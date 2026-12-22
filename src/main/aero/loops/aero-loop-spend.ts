import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { AeroAutonomyPause } from '../autonomy/aero-autonomy-runtime'
import { assertAeroSpendAllowed, recordAeroSpend } from '../autonomy/aero-spend-ledger'
import { AeroClaudeCostMeter } from './aero-claude-cost-meter'

type Open = { loopId: string; meter: AeroClaudeCostMeter; usd: number }

let turnOf: (sessionId: string) => string | null = () => null
const open = new Map<string, Open>()
let writing: Promise<void> = Promise.resolve()

const dataDirectory = (): string => getAppEnvironment().getPath('userData')

/** Names the loop whose own turn a chat is running, so the user's turns are never counted. */
export function trackAeroLoopTurns(read: (sessionId: string) => string | null): void {
  turnOf = read
}

/** Writes what a chat's loop spent so far; a write that fails is tried again with the next one. */
function settle(sessionId: string): Promise<void> {
  const spent = open.get(sessionId)
  if (!spent || spent.usd === 0) {
    return writing
  }
  const { usd, loopId } = spent
  spent.usd = 0
  const write = writing.then(() =>
    recordAeroSpend(dataDirectory(), { surface: 'loop', key: loopId, usd })
  )
  writing = write.catch((error: unknown) => {
    console.error('[aero] Recording what a loop spent failed', error)
    const now = open.get(sessionId)
    if (now?.loopId === loopId) {
      now.usd += usd
    } else {
      open.set(sessionId, { loopId, meter: new AeroClaudeCostMeter(), usd })
    }
  })
  return write
}

/** Every Claude frame passes here; a chat without a loop costs one lookup. */
export function observeAeroLoopSpend(sessionId: string, frame: Record<string, unknown>): void {
  const loopId = turnOf(sessionId)
  let spent = open.get(sessionId)
  if (loopId && spent?.loopId !== loopId) {
    void settle(sessionId).catch(() => {})
    spent = { loopId, meter: new AeroClaudeCostMeter(), usd: 0 }
    open.set(sessionId, spent)
  }
  if (loopId && spent) {
    spent.usd += spent.meter.observe(frame)
  }
  if (spent && frame.type === 'result') {
    void settle(sessionId).catch(() => {})
  }
}

/** Whether the dollar budgets hold back the loop's next message. Rejects when they cannot be read. */
export async function isAeroLoopOverBudget(sessionId: string, loopId: string): Promise<boolean> {
  await settle(sessionId)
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
