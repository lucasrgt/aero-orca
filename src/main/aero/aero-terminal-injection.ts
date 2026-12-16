import { homedir } from 'node:os'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import {
  findAgentExecutableIndex,
  isAgentExecutableToken,
  withArgsAfterAgentExecutable
} from '../../shared/agent-launch/startup/agent-executable-args'
import { findClaudeExecutableIndex } from '../../shared/agent-launch/startup/agent-resume-launch-command'
import { SETUP_AGENT_SEQUENCE_STARTUP_COMMAND_ENV } from '../../shared/agent-launch/startup/setup-agent-sequencing'
import {
  quoteStartupArg,
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { mcpServerWorkspaceKeyOf } from '../../shared/mcp-servers/mcp-servers'
import {
  CLAUDE_CLI_FLAG_PROBE_BUDGET_MS,
  CLAUDE_PLUGIN_DIR_FLAG,
  claudeCliFlagSupport
} from '../claude/cli-capabilities/claude-cli-flag-support'
import { isClaudeSideloadingRefused } from '../claude/configuration/claude-sideload-policy'
import {
  codexArgsHookKeys,
  codexArgsMcpServerNames
} from '../codex/structured/launch/codex-structured-launch-args'
import { resolveCommandOnLocalPath } from '../ipc/command-path/command-path-resolver'
import { agentOwnMcpServerNames } from '../mcp-servers/agent-own-mcp-server-names'
import { mcpServerEntriesForLaunch } from '../mcp-servers/mcp-host-list-launch'
import { codexTerminalMcpArgs } from '../mcp-servers/terminal/codex-terminal-mcp-args'
import {
  terminalMcpAdapterFor,
  terminalMcpExecutable
} from '../mcp-servers/terminal/terminal-mcp-adapters'
import {
  claudeRefusesMcpConfig,
  type TerminalMcpLaunch
} from '../mcp-servers/terminal/terminal-mcp-delivery'
import { withSpawnTerminalMcpServers as withHostListMcpServers } from '../mcp-servers/terminal/terminal-mcp-spawn-step'
import { hasAeroAgentData } from './aero-agent-repo'
import { prepareAeroAgentInjection, type PreparedAeroInjection } from './aero-agent-injection'
import { codexRunsThroughBatchShim } from './aero-codex-batch-shim'
import { aeroCodexHookArgs } from './aero-codex-hooks'
import { AERO_KNOWLEDGE_SERVER_NAME } from './aero-injection-plugin'

export type AeroTerminalInjectionInput = {
  command: string | undefined
  launchAgent: TuiAgent | undefined
  shell: AgentStartupShell
  cwd: string | undefined
  /** The spawn's env; a launch after a setup script keeps its agent command in it. */
  env: Record<string, string>
  worktreeId: string | undefined
  codexHome: string | null
  isLocalFreshLaunch: boolean
}

async function hostListServerNames(
  agent: string,
  worktreeId: string | undefined
): Promise<string[]> {
  const key = worktreeId ? mcpServerWorkspaceKeyOf(worktreeId) : null
  const { entries } = await mcpServerEntriesForLaunch(agent, { key }).catch(() => ({
    entries: []
  }))
  return entries.map(({ server }) => server.name)
}

/** Every name the run already has: the agent's own config files, the host list, the command line. */
async function takenServerNames(
  input: AeroTerminalInjectionInput,
  agent: 'claude' | 'codex',
  command: string,
  cwd: string
): Promise<string[]> {
  const ownEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...input.env,
    ...(input.codexHome ? { CODEX_HOME: input.codexHome } : {})
  }
  const parsed = agent === 'codex' ? tokenizeStartupCommand(command, input.shell) : null
  const [own, host] = await Promise.all([
    agentOwnMcpServerNames(agent, ownEnv, cwd).catch((): string[] => []),
    hostListServerNames(agent, input.worktreeId)
  ])
  return [...own, ...host, ...(parsed?.ok ? codexArgsMcpServerNames(parsed.tokens) : [])]
}

/** The environment the agent's command is looked up in: Orca's, with the spawn's laid over it. */
function spawnEnv(input: AeroTerminalInjectionInput): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries({ ...process.env, ...input.env })) {
    if (value !== undefined) {
      env[key] = value
    }
  }
  return env
}

// Forward slashes spare a bash-flavoured Windows shell from quoting every backslash.
const slashed = (path: string): string => path.replaceAll('\\', '/')

/**
 * The args Claude takes for one run. `--plugin-dir` only for a Claude proven new enough (an older one
 * exits on the unknown option), `--mcp-config` only when managed settings allow it and no server is
 * already named `knowledge`. Neither when managed settings refuse sideloading, where Claude exits.
 */
async function claudeInjectionArgs(
  input: AeroTerminalInjectionInput,
  prepared: PreparedAeroInjection,
  command: string,
  cwd: string
): Promise<string[]> {
  const adapter = terminalMcpAdapterFor('claude')
  const launch: TerminalMcpLaunch = {
    servers: [],
    token: null,
    command,
    shell: input.shell,
    env: input.env,
    cwd
  }
  const executable = adapter && terminalMcpExecutable(adapter, launch)
  if (!executable) {
    return []
  }
  const env = spawnEnv(input)
  if (await isClaudeSideloadingRefused({ env })) {
    return []
  }
  const resolved = await resolveCommandOnLocalPath(executable, { env, cwd }).catch(() => null)
  const takesPluginDirs =
    resolved !== null &&
    (await claudeCliFlagSupport.check(
      CLAUDE_PLUGIN_DIR_FLAG,
      { command: resolved, cwd: cwd || homedir(), env },
      // The native-chat budget: the 250 ms cached-check budget misses the first terminal per worktree.
      CLAUDE_CLI_FLAG_PROBE_BUDGET_MS
    )) === 'supported'
  const serverFree =
    !(await claudeRefusesMcpConfig(launch, executable)) &&
    !(await takenServerNames(input, 'claude', command, cwd)).includes(AERO_KNOWLEDGE_SERVER_NAME)
  return [
    ...(takesPluginDirs ? ['--plugin-dir', slashed(prepared.pluginDir)] : []),
    ...(serverFree ? [`--mcp-config=${slashed(prepared.mcpConfigPath)}`] : [])
  ]
}

/**
 * The server, unless the name is taken (Codex dotted overrides merge into a user's same-named
 * server), and the hooks with their trust, unless the command sets hooks of its own (a later
 * `hooks.state` or same-event override would replace ours, and Codex would ask to review them)
 * or runs Codex through a Windows batch shim, which would read the trust key as a redirect.
 */
async function codexInjectionArgs(
  input: AeroTerminalInjectionInput,
  prepared: PreparedAeroInjection,
  command: string,
  cwd: string
): Promise<string[]> {
  const parsed = tokenizeStartupCommand(command, input.shell)
  const adapter = terminalMcpAdapterFor('codex')
  const executable =
    adapter &&
    terminalMcpExecutable(adapter, {
      servers: [],
      token: null,
      command,
      shell: input.shell,
      env: input.env,
      cwd
    })
  const hookArgs =
    parsed.ok &&
    codexArgsHookKeys(parsed.tokens).length === 0 &&
    !(await codexRunsThroughBatchShim({
      executable,
      shell: input.shell,
      env: spawnEnv(input),
      cwd
    }))
      ? (aeroCodexHookArgs(prepared.codexHooks, input.shell) ?? [])
      : []
  if ((await takenServerNames(input, 'codex', command, cwd)).includes(AERO_KNOWLEDGE_SERVER_NAME)) {
    return hookArgs
  }
  const { args, skipped } = codexTerminalMcpArgs(
    [
      {
        name: AERO_KNOWLEDGE_SERVER_NAME,
        command: prepared.server.command,
        args: prepared.server.args,
        ...(prepared.server.env ? { env: prepared.server.env } : {})
      }
    ],
    input.shell
  )
  return [...(skipped.length === 0 ? args : []), ...hookArgs]
}

/**
 * The terminal command with the plugin (Claude) or the hooks (Codex) and the `knowledge` server
 * passed as arguments of this run only, never written into the user's own agent config. Unchanged for another agent, a remote or WSL pane,
 * a restored session, an agent CLI that can't take them, or a command that is not a plain call of it.
 */
export async function withAeroTerminalInjection(
  input: AeroTerminalInjectionInput
): Promise<string | undefined> {
  // A launch never waits on, or fails with, the injection: a broken mapping included.
  return injectAeroTerminalAgent(input).catch((error: unknown) => {
    console.warn('[aero] terminal injection skipped; the agent starts without it', error)
    return input.command
  })
}

async function injectAeroTerminalAgent(
  input: AeroTerminalInjectionInput
): Promise<string | undefined> {
  const { command, launchAgent, cwd } = input
  if (
    !command ||
    !cwd ||
    !input.isLocalFreshLaunch ||
    (launchAgent !== 'claude' && launchAgent !== 'codex') ||
    !(await hasAeroAgentData(cwd))
  ) {
    return command
  }
  // After a setup script the agent's command runs from this variable, as for the host list's servers.
  const sequenced = input.env[SETUP_AGENT_SEQUENCE_STARTUP_COMMAND_ENV]
  const target = sequenced ?? command
  const prepared = await prepareAeroAgentInjection()
  if (!prepared) {
    return command
  }
  const args = await (launchAgent === 'claude' ? claudeInjectionArgs : codexInjectionArgs)(
    input,
    prepared,
    target,
    cwd
  ).catch((error: unknown): string[] => {
    console.warn('[aero] terminal injection skipped; the agent starts without it', error)
    return []
  })
  if (args.length === 0) {
    return command
  }
  const findIndex =
    launchAgent === 'claude'
      ? findClaudeExecutableIndex
      : (tokens: readonly string[], shell: AgentStartupShell) =>
          findAgentExecutableIndex(tokens, shell, (token) =>
            isAgentExecutableToken(token, ['codex'])
          )
  const rewritten =
    withArgsAfterAgentExecutable(
      target,
      input.shell,
      findIndex,
      args.map((arg) => ` ${quoteStartupArg(arg, input.shell)}`).join('')
    ) ?? target
  if (sequenced === undefined) {
    return rewritten
  }
  if (rewritten !== sequenced) {
    input.env[SETUP_AGENT_SEQUENCE_STARTUP_COMMAND_ENV] = rewritten
  }
  return command
}

/**
 * The spawn assembly's MCP step (the host list's servers), then this fork's Aero injection on the
 * resulting command: one call in the assembly keeps that upstream file at its line limit.
 */
export async function withSpawnTerminalMcpServers(
  ...[spawn, launch]: Parameters<typeof withHostListMcpServers>
): ReturnType<typeof withHostListMcpServers> {
  const mcp = await withHostListMcpServers(spawn, launch)
  mcp.command = await withAeroTerminalInjection({
    command: mcp.command,
    launchAgent: launch.launchAgent,
    shell: launch.shell,
    cwd: spawn.cwd,
    env: launch.env,
    worktreeId: spawn.args.worktreeId,
    codexHome: spawn.selectedCodexHomePath,
    isLocalFreshLaunch:
      !launch.connectionId &&
      spawn.codexRuntime !== 'wsl' &&
      !spawn.preAdoptedStablePane &&
      spawn.launchCommand !== undefined
  })
  return mcp
}
