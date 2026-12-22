import { z } from 'zod'
import type { AeroAutonomyControl } from '../../../shared/aero/aero-autonomy-control'
import { AeroSpendCaps, noAeroSpendCaps } from '../../../shared/aero/aero-spend'

const note = z.string().max(4000)
/** Changes with their own full-trust entry point, kept out of the panel's general `change` call. */
export const AeroOwnerMutation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('spend-caps'), caps: AeroSpendCaps, note }),
  z.strictObject({ action: z.literal('spend-reset'), note })
])
export type AeroOwnerMutation = z.infer<typeof AeroOwnerMutation>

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
  }
}
