import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const AeroAgentCreditParams = lazyZodSchema(() =>
  z.strictObject({ repo: z.string().trim().min(1).max(4_096), charge: z.literal(true).optional() })
)
