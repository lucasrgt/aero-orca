import type { BotToolInput } from '../../../../../shared/bot-tools'
import {
  ALL_MCP_SERVER_WORKSPACES,
  type McpServerWorkspaces
} from '../../../../../shared/mcp-servers/mcp-servers'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  addMcpServer,
  setMcpServerWorkspaces,
  type McpServerView
} from '@/runtime/mcp-servers/mcp-servers-client'

export type AeroSystemServerId = 'codegraph' | 'chrome-devtools'

// Exact reviewed versions: npx would otherwise run whatever was published last.
const CODEGRAPH = '@colbymchenry/codegraph@1.6.7'
const CHROME_DEVTOOLS = 'chrome-devtools-mcp@1.17.0'
export const CODEGRAPH_INIT_COMMAND = `npx -y ${CODEGRAPH} init`

const NO_WORKSPACES: McpServerWorkspaces = { later: false, on: [], off: [] }

// npx, so the picked host needs only Node: Orca wraps it for Windows.
const SYSTEM_SERVERS: Record<AeroSystemServerId, BotToolInput> = {
  codegraph: {
    name: 'codegraph',
    command: 'npx',
    args: ['-y', CODEGRAPH, 'serve', '--mcp'],
    env: []
  },
  'chrome-devtools': {
    name: 'chrome-devtools',
    command: 'npx',
    // Both flags keep visited URLs and usage from being sent to Google.
    args: ['-y', CHROME_DEVTOOLS, '--no-usage-statistics', '--no-performance-crux'],
    env: []
  }
}

export function aeroSystemServer(
  id: AeroSystemServerId,
  servers: readonly McpServerView[]
): McpServerView | undefined {
  return servers.find((server) => server.name === id)
}

/** On anywhere counts as on; its page narrows it to some projects. */
export function isAeroSystemServerOn(server: McpServerView | undefined): boolean {
  return server !== undefined && (server.workspaces.later || server.workspaces.on.length > 0)
}

/** Off keeps the server in the list, on nowhere; on brings back the projects it was on in before. */
export async function setAeroSystemServer(
  target: RuntimeClientTarget,
  id: AeroSystemServerId,
  server: McpServerView | undefined,
  enabled: boolean
): Promise<void> {
  if (server) {
    await setMcpServerWorkspaces(
      target,
      server.id,
      enabled ? (server.aeroScopeBeforeOff ?? ALL_MCP_SERVER_WORKSPACES) : NO_WORKSPACES,
      server.workspaces
    )
  } else if (enabled) {
    await addMcpServer(target, { config: SYSTEM_SERVERS[id] })
  }
}
