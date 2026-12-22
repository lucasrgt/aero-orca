import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { AeroAutonomyControl } from '../../../shared/aero/aero-autonomy-control'
import { AeroSpendCaps, hasAeroSpendCaps, noAeroSpendCaps } from '../../../shared/aero/aero-spend'
import { AeroAutonomyTransfer } from '../../../shared/aero/state-transfer/aero-state-file'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

const note = lazyZodSchema(() => z.string().max(4000))
/** Changes with their own full-trust entry point, kept out of the panel's general `change` call. */
export const AeroOwnerMutation = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('spend-caps'), caps: AeroSpendCaps, note }),
    z.strictObject({ action: z.literal('spend-reset'), note }),
    z.strictObject({
      action: z.literal('import'),
      /** What the user saw being replaced; controls that moved since are left alone. */
      expected: AeroAutonomyTransfer,
      next: AeroAutonomyTransfer,
      note
    })
  ])
)
export type AeroOwnerMutation = z.infer<typeof AeroOwnerMutation>

/** The part of the controls an export carries and an import replaces. */
export function aeroAutonomyTransferOf(state: AeroAutonomyControl): AeroAutonomyTransfer {
  return {
    grants: { ...state.grants },
    reportOnly: { ...state.reportOnly },
    weeklyPct: state.budget.weeklyPct,
    freePct: state.credit?.freePct ?? 100,
    spendCaps: state.spend?.caps ?? noAeroSpendCaps()
  }
}

/** The limits the owner last chose, from the history. Their default is the loosest value, so a file
 *  that is back at it is only the owner's doing when the history says so. */
export function lastAeroOwnerLimits(
  state: AeroAutonomyControl
): Pick<AeroAutonomyTransfer, 'freePct' | 'spendCaps'> {
  const last = (action: 'free-budget' | 'spend-caps') => {
    const entry = state.history.findLast(
      (candidate) => candidate.action === action || candidate.action === 'import'
    )
    return {
      own: entry?.action === action ? entry.after : undefined,
      imported:
        entry?.action === 'import' ? AeroAutonomyTransfer.parse(JSON.parse(entry.after)) : undefined
    }
  }
  const free = last('free-budget'),
    caps = last('spend-caps')
  return {
    freePct: free.imported?.freePct ?? Number(free.own ?? 100),
    spendCaps:
      caps.imported?.spendCaps ??
      (caps.own === undefined ? noAeroSpendCaps() : AeroSpendCaps.parse(JSON.parse(caps.own)))
  }
}

export const savesAeroSpendCaps = (state: AeroAutonomyControl): boolean =>
  hasAeroSpendCaps(state.spend?.caps) || hasAeroSpendCaps(lastAeroOwnerLimits(state).spendCaps)

/** Applies the change to `state` in place and tells the history what it replaced. */
export function applyAeroOwnerMutation(
  state: AeroAutonomyControl,
  input: AeroOwnerMutation,
  now: number
): { before: string; after: string } {
  const spend = state.spend ?? { caps: noAeroSpendCaps() }
  switch (input.action) {
    case 'spend-caps':
      state.spend = { ...spend, caps: input.caps }
      return { before: JSON.stringify(spend.caps), after: JSON.stringify(input.caps) }
    case 'spend-reset':
      state.spend = { ...spend, resetAt: now }
      return { before: JSON.stringify(spend.resetAt ?? null), after: String(now) }
    case 'import': {
      const before = aeroAutonomyTransferOf(state)
      if (!isDeepStrictEqual(before, input.expected)) {
        throw new Error('The autonomy controls changed since the import was reviewed')
      }
      const { grants, reportOnly, weeklyPct, freePct, spendCaps } = input.next
      state.grants = grants
      state.reportOnly = Object.fromEntries(Object.entries(reportOnly).filter(([, on]) => on))
      state.budget.weeklyPct = weeklyPct
      state.credit = { approvedUntil: null, ownerActivity: {}, ...state.credit, freePct }
      state.spend = { ...spend, caps: spendCaps }
      return { before: JSON.stringify(before), after: JSON.stringify(input.next) }
    }
  }
}
