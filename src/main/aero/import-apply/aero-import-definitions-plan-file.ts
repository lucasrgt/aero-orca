import { z } from 'zod'
import { NewBotNameSchema } from '../../../shared/bot-types'
import { BotLaunchSchema } from '../../../shared/bots/bot-launch'
import { BotProjectSchema } from '../../../shared/bots/bot-project-groups'

/** Written into the built profile by `import apply`; the app turns it into automations and bots on its first open. */
export const DEFINITIONS_PLAN_FILE = 'aero-definitions-plan.json'
/** Written by the app once it has tried: what was created, what was already there, what failed. */
export const DEFINITIONS_RECEIPT_FILE = 'aero-definitions-receipt.json'

/** The Orca agent that runs the definition. */
const PlanAgentSchema = z.enum(['claude', 'codex'])

export const AutomationPlanSchema = z.object({
  sourceId: z.string(),
  repoId: z.string().min(1),
  repoPath: z.string().min(1),
  name: z.string().min(1),
  agent: PlanAgentSchema,
  prompt: z.string().min(1),
  schedule: z.string().min(1),
  extraAgentArgs: z.string().optional()
})
export const BotPlanSchema = z.object({
  sourceId: z.string(),
  name: NewBotNameSchema.min(1),
  agent: PlanAgentSchema,
  project: BotProjectSchema.min(1),
  soul: z.string().min(1),
  launch: BotLaunchSchema.optional()
})
export const DefinitionsPlanFileSchema = z.object({
  schema: z.literal(1),
  plannedAt: z.string(),
  automations: z.array(AutomationPlanSchema),
  bots: z.array(BotPlanSchema)
})

export type AutomationPlan = z.infer<typeof AutomationPlanSchema>
export type BotPlan = z.infer<typeof BotPlanSchema>
export type DefinitionsPlanFile = z.infer<typeof DefinitionsPlanFileSchema>
