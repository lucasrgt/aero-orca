import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'
import type { AeroDispatchStatus } from '../../../shared/aero/aero-autopilot-dispatch'
import type { AeroAutopilotRunInput } from '../../../shared/aero/aero-autopilot-run'
import { readAeroDispatchView, type AeroDispatchView } from './aero-autopilot-dispatch-gather'
import {
  claimAeroDispatchStart,
  readAeroDispatchLedger,
  settleAeroDispatchStart
} from './aero-autopilot-dispatch-store'
import type { AeroAutomaticRun } from './aero-autopilot-run-context'
import { isAnyAeroAutopilotRunActive } from './aero-autopilot-run-control'

export type AeroDispatchServices = {
  dataDirectory: string
  now: () => number
  /** Kanban roots of the registered local projects; a project that was removed is never served. */
  roots: () => Promise<string[]>
  /** False while Stop is engaged or no project is switched on, so an idle tick reads one file. */
  wanted: () => Promise<boolean>
  readSnapshot: (root: string) => Promise<AeroAutonomySnapshot>
  /** Asks for a new usage reading; the native reader sleeps while no window is focused. */
  requestUsage: () => void
  start: (input: AeroAutopilotRunInput, automatic: AeroAutomaticRun) => Promise<{ id: string }>
  /** The app is quitting or installing an update. */
  closing: () => boolean
}

/** `off`: nothing to do until the controls change. `active`: something is under way, look again soon. */
export type AeroDispatchTick = 'off' | 'active' | 'idle'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createAeroAutopilotDispatcher(services: AeroDispatchServices) {
  let ticking = false

  const view = async (root: string): Promise<AeroDispatchView> =>
    readAeroDispatchView(
      services.dataDirectory,
      root,
      await services.readSnapshot(root),
      services.now()
    )

  /** Re-read right before money is spent: the owner may have changed their mind. */
  const assertAllowed = async (root: string): Promise<void> => {
    const current = await view(root)
    if (current.stopped || !current.enabled || services.closing()) {
      throw new Error('Automatic work is no longer allowed in this project')
    }
  }

  const start = async (current: AeroDispatchView): Promise<void> => {
    const card = current.decision.card
    if (!card) {
      return
    }
    const claim = await claimAeroDispatchStart(
      services.dataDirectory,
      {
        source: current.root,
        board: current.board,
        card: card.id,
        title: card.title,
        fingerprint: card.fingerprint
      },
      services.now()
    )
    if (!claim) {
      return
    }
    let result: { run: string } | { refused: string }
    try {
      const { id } = await services.start(
        {
          path: current.root,
          board: current.board,
          card: card.id,
          fingerprint: card.fingerprint,
          note: '',
          ...current.limits
        },
        { assertAllowed: () => assertAllowed(current.root) }
      )
      result = { run: id }
    } catch (error) {
      result = { refused: message(error) }
    }
    await settleAeroDispatchStart(services.dataDirectory, claim, result)
  }

  return {
    /** One pass: starts at most one card. */
    tick: async (): Promise<AeroDispatchTick> => {
      if (ticking || services.closing()) {
        return 'idle'
      }
      ticking = true
      let result: AeroDispatchTick = 'idle'
      try {
        if (!(await services.wanted())) {
          return 'off'
        }
        for (const root of await services.roots()) {
          // One broken project must not hold back the others.
          try {
            const current = await view(root)
            if (!current.enabled || current.stopped) {
              continue
            }
            if (current.decision.reason.code === 'usage' && current.waiting) {
              services.requestUsage()
              result = 'active'
            }
            if (current.decision.card) {
              await start(current)
              return 'active'
            }
          } catch (error) {
            console.error('[aero] The Autopilot dispatcher skipped a project', error)
          }
        }
        return isAnyAeroAutopilotRunActive() ? 'active' : result
      } finally {
        ticking = false
      }
    },
    status: async (root: string): Promise<AeroDispatchStatus> => {
      const current = await view(root)
      const ledger = await readAeroDispatchLedger(services.dataDirectory)
      const lastStart = ledger.starts.findLast((entry) => entry.source === root)
      return {
        enabled: current.enabled,
        limits: current.limits,
        reason: current.decision.reason,
        ...(current.decision.card ? { next: current.decision.card.title } : {}),
        ...(lastStart
          ? {
              lastStart: {
                at: lastStart.at,
                card: lastStart.card,
                title: lastStart.title,
                state: lastStart.state,
                reason: lastStart.reason
              }
            }
          : {})
      }
    }
  }
}
export type AeroAutopilotDispatcher = ReturnType<typeof createAeroAutopilotDispatcher>
