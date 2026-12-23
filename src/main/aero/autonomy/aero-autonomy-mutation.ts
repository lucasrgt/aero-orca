import { z } from 'zod'
import { AeroAutonomyLevel } from '../../../shared/aero/aero-autonomy-control'
import { AeroDispatchLimits } from '../../../shared/aero/aero-autopilot-dispatch'
import { AERO_PROJECT_ORDER_MAX } from '../../../shared/aero/aero-project-order'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { AeroOwnerMutation } from './aero-owner-mutation'

const percentage = lazyZodSchema(() => z.number().finite().min(0).max(100))
export const AeroAutonomyMutation = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('free-budget'),
      pct: percentage,
      note: z.string().max(4000)
    }),
    z.strictObject({
      action: z.literal('work-block'),
      until: z.number().finite().positive().nullable(),
      /** Change only the block this history entry started; otherwise leave the controls as they are. */
      onlyIf: z.uuid().optional(),
      note: z.string().max(4000)
    }),
    z.strictObject({
      action: z.literal('grant'),
      level: AeroAutonomyLevel,
      note: z.string().max(4000)
    }),
    z.strictObject({ action: z.literal('stop'), engaged: z.boolean(), note: z.string().max(4000) }),
    z.strictObject({
      action: z.literal('budget'),
      pct: percentage.nullable(),
      note: z.string().max(4000)
    }),
    z.strictObject({
      action: z.literal('temporary'),
      cap: z.strictObject({ pct: percentage, until: z.number().finite().positive() }).nullable(),
      note: z.string().max(4000)
    }),
    z.strictObject({
      action: z.literal('report-only'),
      enabled: z.boolean(),
      note: z.string().max(4000)
    })
  ])
)

const ownerActivityMutation = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('owner-activity'),
    accountId: z.string().min(1).max(4000),
    at: z.number().finite().nonnegative(),
    resetsAt: z.number().finite().positive(),
    weekStartsAt: z.number().finite().nonnegative(),
    note: z.string().max(4000)
  })
)
const dispatchMutation = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('dispatch'),
    limits: AeroDispatchLimits.nullable(),
    note: z.string().max(4000)
  })
)
const priorityMutation = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('priority'),
    /** Every project shown to the owner, first to last. */
    order: z.array(z.string().min(1).max(4096)).max(AERO_PROJECT_ORDER_MAX),
    note: z.string().max(4000)
  })
)
/** Every change the controls take; the ones beyond the panel's have their own entry points. */
export const AeroControlMutation = lazyZodSchema(() =>
  z.union([
    AeroAutonomyMutation,
    ownerActivityMutation,
    dispatchMutation,
    priorityMutation,
    AeroOwnerMutation
  ])
)
