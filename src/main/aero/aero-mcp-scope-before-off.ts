import {
  McpServerWorkspacesSchema,
  type McpServer,
  type McpServerWorkspaces
} from '../../shared/mcp-servers/mcp-servers'

const isOnSomewhere = ({ later, on }: McpServerWorkspaces): boolean => later || on.length > 0

/** The remembered scope of a server that is off everywhere, for a client's switch to restore. */
export function aeroScopeBeforeOffOf(
  extras: Record<string, unknown>
): Pick<McpServer, 'aeroScopeBeforeOff'> {
  const scope = McpServerWorkspacesSchema.safeParse(extras.aeroScopeBeforeOff).data
  return scope ? { aeroScopeBeforeOff: scope } : {}
}

/** Kept on the host's own entry, so any client, and the next run, can bring it back. */
export function withAeroScopeBeforeOff(
  { aeroScopeBeforeOff, ...extras }: Record<string, unknown>,
  stored: McpServerWorkspaces,
  next: McpServerWorkspaces
): Record<string, unknown> {
  if (isOnSomewhere(next)) {
    return extras
  }
  const scope = isOnSomewhere(stored) ? stored : aeroScopeBeforeOff
  return scope === undefined ? extras : { ...extras, aeroScopeBeforeOff: scope }
}
