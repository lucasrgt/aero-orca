import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'
import type {
  AeroDispatchCard,
  AeroDispatchStatus
} from '../../../shared/aero/aero-autopilot-dispatch'
import type { AeroAutopilotRunInput } from '../../../shared/aero/aero-autopilot-run'
import { orderAeroProjects } from '../../../shared/aero/aero-project-order'
import { aeroAttachmentsDigest } from './aero-autopilot-attachments'
import { advanceAeroAutoMerges, type AeroAutoMergeServices } from './aero-autopilot-auto-merge'
import { aeroAutonomyRepoKey, readAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import { AeroAutonomyPause } from '../autonomy/aero-autonomy-runtime'
import {
  readAeroDispatchView,
  type AeroDispatchOwnRun,
  type AeroDispatchView
} from './aero-autopilot-dispatch-gather'
import {
  claimAeroDispatchStart,
  readAeroDispatchLedger,
  settleAeroDispatchStart
} from './aero-autopilot-dispatch-store'
import type { AeroAutomaticRun } from './aero-autopilot-run-context'
import { isAnyAeroAutopilotRunActive } from './aero-autopilot-run-control'
import { isAeroAutopilotSlotHeld } from './aero-autopilot-run-store'

export type AeroDispatchServices = Omit<AeroAutoMergeServices, 'assertAllowed'> & {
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

  const refused = 'Automatic work is no longer allowed in this project'
  /** Re-read right before a remote branch is touched: the owner may have changed their mind. */
  const assertMergeAllowed = async (root: string): Promise<void> => {
    const current = await view(root)
    if (current.stopped || !current.enabled || services.closing() || !current.merges) {
      throw new Error(refused)
    }
  }

  const automaticRun = (current: AeroDispatchView, card: AeroDispatchCard): AeroAutomaticRun => {
    const { root, limits } = current
    const assertGates = async (own: AeroDispatchOwnRun): Promise<void> => {
      const { decision } = await readAeroDispatchView(
        services.dataDirectory,
        root,
        await services.readSnapshot(root),
        services.now(),
        own
      )
      if (services.closing() || !decision.card) {
        const { code, detail } = decision.reason
        throw new Error(`${refused} (${detail ? `${code}: ${detail}` : code})`)
      }
    }
    return {
      levelCap: current.merges ? 'merge' : 'pr',
      assertStart: () => assertGates({ card, limits, started: false }),
      assertSpend: async (minutesLeft, hashes) => {
        if (aeroAttachmentsDigest(hashes) !== (card.attachments ?? '')) {
          throw new Error('An attachment changed after you let this card run; review it again')
        }
        await assertGates({ card, limits: { ...limits, maxMinutes: minutesLeft }, started: true })
      },
      assertEnabled: async () => {
        const control = await readAeroAutonomyControl(services.dataDirectory)
        if (!control.dispatch?.[aeroAutonomyRepoKey(root)]) {
          throw new AeroAutonomyPause(
            'stopped',
            'Automatic runs were switched off for this project'
          )
        }
      }
    }
  }

  /** Whether a run began; a refused start leaves the turn to the next project. */
  const start = async (current: AeroDispatchView): Promise<boolean> => {
    const card = current.decision.card
    if (!card) {
      return false
    }
    const claim = await claimAeroDispatchStart(
      services.dataDirectory,
      {
        source: current.root,
        board: current.board,
        card: card.id,
        title: card.title,
        fingerprint: card.fingerprint,
        levelCap: current.merges ? 'merge' : 'pr'
      },
      services.now()
    )
    if (!claim) {
      return false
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
        automaticRun(current, card)
      )
      result = { run: id }
    } catch (error) {
      result = { refused: message(error) }
    }
    const settled = settleAeroDispatchStart(services.dataDirectory, claim, result)
    if ('refused' in result) {
      await settled
      return false
    }
    // An unsettled claim already keeps the card from a second run; the run itself goes on.
    await settled.catch((error: unknown) =>
      console.error('[aero] A started Autopilot run could not be recorded', error)
    )
    return true
  }

  return {
    /** One pass: merges what is proven, then tries one card per project until a run begins. */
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
        const { priority } = await readAeroAutonomyControl(services.dataDirectory)
        const roots = orderAeroProjects(await services.roots(), priority, aeroAutonomyRepoKey)
        for (const root of roots) {
          if (services.closing()) {
            break
          }
          // One broken project must not hold back the others.
          try {
            let current = await view(root)
            if (!current.enabled || current.stopped) {
              continue
            }
            if (
              !isAnyAeroAutopilotRunActive() &&
              !(await isAeroAutopilotSlotHeld(services.dataDirectory))
            ) {
              await advanceAeroAutoMerges(
                { ...services, assertAllowed: assertMergeAllowed },
                current
              )
              current = await view(root)
            }
            if (current.decision.reason.code === 'usage' && current.waiting) {
              services.requestUsage()
              result = 'active'
            }
            if (current.decision.card) {
              result = 'active'
              if (await start(current)) {
                return result
              }
            }
            const { merges } = await readAeroDispatchLedger(services.dataDirectory)
            if (merges.some((merge) => merge.source === root && merge.state === 'waiting')) {
              result = 'active'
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
      const lastMerge = ledger.merges.findLast((entry) => entry.source === root)
      return {
        enabled: current.enabled,
        limits: current.limits,
        merges: current.merges,
        reason: current.decision.reason,
        ...(current.decision.card ? { next: current.decision.card.title } : {}),
        // Shown only once the owner allowed something here; before that there is nothing to review.
        ...(current.policyChange && (current.enabled || current.authorized)
          ? { policyChange: current.policyChange }
          : {}),
        held: current.cards
          .filter((card) => card.skip === 'held')
          .map(({ id, title, fingerprint, attachments, facts }) => ({
            card: id,
            title,
            fingerprint,
            attachments,
            facts: facts ?? []
          })),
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
          : {}),
        ...(lastMerge
          ? {
              lastMerge: {
                at: lastMerge.at,
                card: lastMerge.card,
                title: lastMerge.title,
                state: lastMerge.state,
                reason: lastMerge.reason
              }
            }
          : {})
      }
    }
  }
}
export type AeroAutopilotDispatcher = ReturnType<typeof createAeroAutopilotDispatcher>
