import type { AeroIntakeStatus } from '../../../shared/aero/intake/aero-intake-panel'
import type { AeroSuggestCode } from '../../../shared/aero/intake/aero-suggest-gate'
import {
  aeroKnownTitles,
  aeroSuggestPrompt,
  isAeroSourceKnown,
  planAeroSuggestions,
  readAeroSuggestions,
  type AeroSuggestion
} from '../../../shared/aero/intake/aero-suggest-plan'
import { orderAeroProjects } from '../../../shared/aero/aero-project-order'
import { readAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import { onAeroAutonomyControlChange } from '../autonomy/aero-autonomy-control-signal'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'
import type { AeroUnattendedClaude } from '../autonomy/aero-unattended-claude'
import { reserveAeroAutopilotStart } from '../autopilot/aero-autopilot-run-control'
import { addAeroIntakeCards } from './aero-intake-board'
import { gatherAeroSignals, type readAeroIssues } from './aero-intake-gather'
import { AeroIntakeUnusableError, readAeroIntake } from './aero-intake-record'
import { claimAeroSuggestDay, settleAeroSuggestDay } from './aero-intake-store'
import { readAeroIntakeView, type AeroIntakeSources, type AeroOwnLook } from './aero-intake-view'
import type { AeroSuggestQuestion } from './aero-suggest-model'

/** An account that could not be verified, or has no room, spent nothing: the same day tries again. */
const RETRY_MS = 15 * 60_000
/** The owner took back what a look rests on; credit that ran out meanwhile was already spent. */
const REVOKED: AeroSuggestCode[] = [
  'off',
  'paused',
  'stopped',
  'grant',
  'policy-changed',
  'policy-invalid',
  'policy-level'
]

export type AeroIntakeServices = AeroIntakeSources & {
  /** The app is quitting or installing an update. */
  closing: () => boolean
  /** Kanban roots of the registered local projects. */
  roots: () => Promise<string[]>
  requestUsage: () => void
  /** The Claude account the look spends, with a way to read its quota. */
  bind: () => Promise<AeroUnattendedClaude>
  ask: (question: AeroSuggestQuestion) => Promise<unknown>
  readIssues: typeof readAeroIssues
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createAeroIntake(services: AeroIntakeServices) {
  const { dataDirectory, now } = services
  let ticking = false,
    retryAt = 0
  const view = (root: string, own?: AeroOwnLook) => readAeroIntakeView(services, root, own)

  /** Aborts `controller` as soon as the owner stops, pauses or switches this off. */
  const watch = (root: string, controller: AbortController) =>
    onAeroAutonomyControlChange(() => {
      void view(root).then(
        ({ reason }) => {
          if (REVOKED.includes(reason.code)) {
            controller.abort(new Error('Suggestions were stopped'))
          }
        },
        (error: unknown) => controller.abort(error)
      )
    })

  const look = async (
    root: string,
    account: AeroUnattendedClaude,
    signal: AbortSignal
  ): Promise<{ made: AeroSuggestion[]; detail: string }> => {
    const first = await view(root, { usage: await account.refresh(now()), claimed: true })
    const { signals, issuesError } = await gatherAeroSignals(
      root,
      first.intake,
      first.cards,
      services.readIssues
    )
    const offered = signals.filter(
      ({ id, marker }) => !isAeroSourceKnown({ source: id, marker }, first.cards, first.dismissed)
    )
    if (offered.length === 0) {
      return { made: [], detail: issuesError }
    }
    // Asked again as late as possible: reading the signals took time and nothing is spent yet.
    const current = await view(root, { usage: await account.refresh(now()), claimed: true })
    if (current.reason.code !== 'ready' || services.closing()) {
      throw new Error(`Suggestions are no longer allowed here (${current.reason.code})`)
    }
    signal.throwIfAborted()
    const answer = await services.ask({
      dataDirectory,
      key: aeroAutonomyRepoKey(root),
      prompt: aeroSuggestPrompt(offered, aeroKnownTitles(current.cards), current.room),
      env: account.env,
      signal
    })
    signal.throwIfAborted()
    const suggestions = readAeroSuggestions(answer, offered)
    const { reason, dismissed, room, board } = await view(root, { claimed: true })
    if (REVOKED.includes(reason.code)) {
      throw new Error(`Suggestions are no longer allowed here (${reason.code})`)
    }
    const { cards } = await addAeroIntakeCards(root, board, 'suggestion', now(), (existing) => ({
      cards: planAeroSuggestions(suggestions, existing, dismissed, room)
    }))
    return { made: cards, detail: issuesError }
  }

  /** One paid look at a project. Today is taken before it spends, so a failure waits for tomorrow. */
  const suggest = async (root: string): Promise<void> => {
    // No run may start meanwhile: a run fails when its board changes under it.
    const release = reserveAeroAutopilotStart()
    const controller = new AbortController()
    const unwatch = watch(root, controller)
    try {
      let account: AeroUnattendedClaude
      try {
        account = await services.bind()
        const usage = await account.refresh(now())
        const { reason } = await view(root, { usage, claimed: false })
        if (reason.code !== 'ready') {
          retryAt = now() + RETRY_MS
          return
        }
      } catch (error) {
        retryAt = now() + RETRY_MS
        console.warn('[aero] Autopilot could not verify the account for suggestions', error)
        return
      }
      if (!(await claimAeroSuggestDay(dataDirectory, root, now()))) {
        return
      }
      const result = await look(root, account, controller.signal).then(
        ({ made, detail }) => ({
          outcome: made.length > 0 ? ('made' as const) : ('nothing' as const),
          made,
          detail
        }),
        (error: unknown) => ({ outcome: 'failed' as const, made: [], detail: message(error) })
      )
      await settleAeroSuggestDay(dataDirectory, root, result, now())
    } finally {
      unwatch()
      release()
    }
  }

  return {
    /** Looks at no more than one project per call. `off`: nothing to do until a control changes. */
    tick: async (): Promise<'off' | 'idle' | 'active'> => {
      if (ticking || services.closing()) {
        return 'idle'
      }
      ticking = true
      try {
        if (Object.keys((await readAeroIntake(dataDirectory)).suggest).length === 0) {
          return 'off'
        }
        if (now() < retryAt) {
          return 'idle'
        }
        const { priority } = await readAeroAutonomyControl(dataDirectory)
        const roots = orderAeroProjects(await services.roots(), priority, aeroAutonomyRepoKey)
        for (const root of roots) {
          // One broken project must not hold back the others.
          try {
            const { reason } = await view(root)
            if (reason.code === 'usage') {
              services.requestUsage()
            } else if (reason.code === 'ready') {
              await suggest(root)
              return 'active'
            }
          } catch (error) {
            console.error('[aero] Autopilot could not look for suggestions in a project', error)
          }
        }
        return 'idle'
      } finally {
        ticking = false
      }
    },

    status: async (root: string): Promise<AeroIntakeStatus> => {
      const current = await view(root).catch((error: unknown) => {
        if (error instanceof AeroIntakeUnusableError) {
          return undefined
        }
        throw error
      })
      if (!current) {
        // Shown as on, so the owner can switch it off, which starts a new record.
        return { enabled: true, reason: { code: 'record' }, github: { listed: false, label: '' } }
      }
      const { reason, intake } = current
      const { suggest: enabled, last } = await readAeroIntake(dataDirectory)
      const key = aeroAutonomyRepoKey(root)
      return {
        enabled: enabled[key] === true,
        reason,
        ...(last[key] ? { last: last[key] } : {}),
        github: {
          listed: intake.fileExists && !intake.problem && intake.policy.sources.includes('github'),
          label: intake.policy.github_label
        }
      }
    }
  }
}
export type AeroIntake = ReturnType<typeof createAeroIntake>
