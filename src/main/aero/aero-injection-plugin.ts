import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { quoteStartupArg } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { writePluginFileAtomically } from '../plugins/installation/plugin-atomic-file-write'
import { quotePowerShellLiteral } from '../../shared/shell/launch/powershell-native-argument'
import { wrapWindowsDirectCmdHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import { wrapWindowsPowerShellEncodedCommand } from '../agent-hooks/installation/commands/windows-powershell-hook-launcher'
import { cmdShimArguments } from '../windows/windows-cmd-shim-command'

/** Same name as AeroFortress gives its server, so the tools are `mcp__knowledge__*` there and here. */
export const AERO_KNOWLEDGE_SERVER_NAME = 'knowledge'
const PLUGIN_NAME = 'aero-agent-injection'
/** Seconds an agent waits for one of the hooks: a pack or a recall, never a long job. */
export const AERO_HOOK_TIMEOUT_SECONDS = 20
const MCP_FILE = 'mcp.json'

export type AeroStdioServer = {
  type: 'stdio'
  command: string
  args: string[]
  env?: Record<string, string>
}

export const USER_DATA_ENV = 'ORCA_USER_DATA_PATH'

/**
 * The `orca aero mcp` server, started the way each platform's launcher needs (a .cmd runs through cmd).
 * `userDataPath` names this app's profile in the server's env, so it finds the external-store mapping
 * whatever environment the agent runs it in.
 */
export function aeroKnowledgeServer(
  launcher: string,
  platform: NodeJS.Platform,
  extraArgs: readonly string[] = [],
  userDataPath?: string
): AeroStdioServer {
  const args = ['aero', 'mcp', ...extraArgs]
  const env = userDataPath ? { env: { [USER_DATA_ENV]: userDataPath } } : {}
  return platform === 'win32' && /\.(cmd|bat)$/i.test(launcher)
    ? {
        type: 'stdio',
        command: 'cmd',
        args: ['/c', launcher, ...cmdShimArguments(args)],
        ...env
      }
    : { type: 'stdio', command: launcher, args, ...env }
}

// Windows hooks run in Git Bash or, without it, PowerShell (Claude Code), or in PowerShell or cmd
// (Codex), so the command must parse in all three: a bare forward-slash path where the path allows
// it, else the encoded PowerShell launcher (as upstream's managed hooks do). The bash form with a
// quoted path is a syntax error in PowerShell.
export function aeroHookCommand(
  launcher: string,
  platform: NodeJS.Platform,
  subcommand: string,
  userDataPath?: string
): string {
  if (platform !== 'win32') {
    const profile = userDataPath
      ? `${USER_DATA_ENV}=${quoteStartupArg(userDataPath, 'posix')} `
      : ''
    return `${profile}${quoteStartupArg(launcher, 'posix')} aero hook ${subcommand}`
  }
  // A bare path cannot carry an environment, so a hook that names the profile uses the encoded launcher.
  const direct = userDataPath ? null : wrapWindowsDirectCmdHookCommand(launcher)
  const profile = userDataPath
    ? `$env:${USER_DATA_ENV} = ${quotePowerShellLiteral(userDataPath)}; `
    : ''
  return direct
    ? `${direct} aero hook ${subcommand}`
    : wrapWindowsPowerShellEncodedCommand(
        `${profile}& ${quotePowerShellLiteral(launcher)} aero hook ${subcommand}; exit $LASTEXITCODE`
      )
}

/** The plugin's files by relative path: two hooks and the MCP config a terminal passes by path. */
export function aeroInjectionPluginFiles(
  launcher: string,
  platform: NodeJS.Platform,
  userDataPath?: string
): Record<string, string> {
  const hook = (subcommand: string): unknown => [
    {
      hooks: [
        {
          type: 'command',
          command: aeroHookCommand(launcher, platform, subcommand, userDataPath),
          timeout: AERO_HOOK_TIMEOUT_SECONDS
        }
      ]
    }
  ]
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
  return {
    '.claude-plugin/plugin.json': json({
      name: PLUGIN_NAME,
      version: '1.0.0',
      description:
        'Gives the agent the AeroFortress workspace pack at session start and the Not You Again scars before each prompt.'
    }),
    'hooks/hooks.json': json({
      hooks: {
        SessionStart: hook('session-start'),
        UserPromptSubmit: hook('prompt-submit')
      }
    }),
    [MCP_FILE]: json({
      mcpServers: {
        [AERO_KNOWLEDGE_SERVER_NAME]: aeroKnowledgeServer(launcher, platform, [], userDataPath)
      }
    })
  }
}

export type AeroInjectionPlugin = { pluginDir: string; mcpConfigPath: string }

/** Writes the plugin under `<userData>/aero-agent-injection`, touching only files whose content moved. */
export async function writeAeroInjectionPlugin(
  userDataPath: string,
  launcher: string,
  platform: NodeJS.Platform = process.platform
): Promise<AeroInjectionPlugin> {
  const pluginDir = join(userDataPath, PLUGIN_NAME)
  for (const [relative, contents] of Object.entries(
    aeroInjectionPluginFiles(launcher, platform, userDataPath)
  )) {
    const target = join(pluginDir, ...relative.split('/'))
    if ((await readFile(target, 'utf8').catch(() => null)) === contents) {
      continue
    }
    await mkdir(join(target, '..'), { recursive: true })
    await writePluginFileAtomically(target, contents)
  }
  return { pluginDir, mcpConfigPath: join(pluginDir, MCP_FILE) }
}
