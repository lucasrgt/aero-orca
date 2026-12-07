import { z } from 'zod'
import { BotToolServerSchema } from '../../../shared/bot-tools'
import { McpServerWorkspacesSchema } from '../../../shared/mcp-servers/mcp-servers'

/** Written into the built profile by `import apply`; the app puts it into its MCP servers list on its first open. */
export const MCP_PLAN_FILE = 'aero-mcp-plan.json'
/** Written by the app once it has tried: what was added, what was already there, what failed (names only). */
export const MCP_RECEIPT_FILE = 'aero-mcp-receipt.json'

export const McpPlanFileSchema = z.object({
  schema: z.literal(1),
  plannedAt: z.string(),
  // The plan holds the servers' environment values, so it is owner-only and gone once adopted.
  servers: z.array(z.object({ server: BotToolServerSchema, workspaces: McpServerWorkspacesSchema }))
})
export type McpPlanFile = z.infer<typeof McpPlanFileSchema>
