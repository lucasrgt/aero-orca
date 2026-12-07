/**
 * MCP servers for Aero Orca (roadmap 3.4). Upstream turned the feature on in #48972 and removed its
 * `ORCA_MCP_SERVERS` switch; this fork has not synced that yet, so every run of the fork (a packaged Aero
 * Orca and `pnpm dev`) turns the switch on itself at startup. `ORCA_MCP_SERVERS=0` keeps it off. Nothing
 * else of upstream's gate is touched, and the sync that brings #48972 makes this file dead: delete it and
 * its one call in the startup preflight then.
 */
export const AERO_MCP_SERVERS_SWITCH = 'ORCA_MCP_SERVERS'

export function applyAeroMcpServersSwitch(
  env: NodeJS.ProcessEnv = process.env,
  options: { e2e?: boolean } = {}
): boolean {
  // An upstream e2e run owns its environment, and an explicit choice (`0` or `1`) is the user's.
  if (options.e2e === true || (env[AERO_MCP_SERVERS_SWITCH] ?? '') !== '') {
    return env[AERO_MCP_SERVERS_SWITCH] === '1'
  }
  env[AERO_MCP_SERVERS_SWITCH] = '1'
  return true
}
