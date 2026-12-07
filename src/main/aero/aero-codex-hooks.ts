import type { AgentStartupShell } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { computeCodexTrustedHash } from '../codex/trust/identity/codex-trust-identity'
import type { CodexEventLabel } from '../codex/trust/toml/config-toml-trust'
import { codexTomlString } from '../mcp-servers/terminal/codex-terminal-mcp-args'
import { AERO_HOOK_TIMEOUT_SECONDS, aeroHookCommand } from './aero-injection-plugin'

const AERO_CODEX_HOOK_EVENTS = [
  { event: 'SessionStart', label: 'session_start', subcommand: 'session-start' },
  { event: 'UserPromptSubmit', label: 'user_prompt_submit', subcommand: 'prompt-submit' }
] as const satisfies readonly { event: string; label: CodexEventLabel; subcommand: string }[]

/** One hook as Codex declares it, with the trust that lets it run without a review prompt. */
export type AeroCodexHook = {
  event: (typeof AERO_CODEX_HOOK_EVENTS)[number]['event']
  command: string
  /** `<source>:<event label>:<group>:<handler>`, the key of `hooks.state`. */
  trustKey: string
  trustedHash: string
}

/**
 * The path Codex names its session-flags layer by, a `-c` override's or a thread's `config`
 * (codex-rs hooks discovery.rs `synthetic_layer_path`; Codex 0.161 lists the hooks under it).
 */
function codexSessionFlagsSource(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'C:\\<session-flags>\\config.toml' : '/<session-flags>/config.toml'
}

/**
 * The two hooks of `orca aero hook` as Codex session flags. Codex runs a hook from that layer only
 * once trusted, and takes the trust from `hooks.state` in the same layer, so a run carries both
 * and never writes the user's config.toml. Each hook is the only one of its event in the layer,
 * hence group and handler 0.
 */
export function aeroCodexHooks(
  launcher: string,
  platform: NodeJS.Platform,
  userDataPath?: string
): AeroCodexHook[] {
  const sourcePath = codexSessionFlagsSource(platform)
  return AERO_CODEX_HOOK_EVENTS.map(({ event, label, subcommand }) => {
    const command = aeroHookCommand(launcher, platform, subcommand, userDataPath)
    return {
      event,
      command,
      trustKey: `${sourcePath}:${label}:0:0`,
      trustedHash: computeCodexTrustedHash({
        sourcePath,
        eventLabel: label,
        groupIndex: 0,
        handlerIndex: 0,
        command,
        timeoutSec: AERO_HOOK_TIMEOUT_SECONDS
      })
    }
  })
}

/** The hooks as a Codex thread's `config` (dotted keys, as `thread/start` and `thread/resume` take). */
export function aeroCodexHookThreadConfig(
  hooks: readonly AeroCodexHook[]
): Record<string, unknown> & { 'hooks.state': Record<string, { trusted_hash: string }> } {
  return {
    ...Object.fromEntries(
      hooks.map(({ event, command }) => [
        `hooks.${event}`,
        [{ hooks: [{ type: 'command', command, timeout: AERO_HOOK_TIMEOUT_SECONDS }] }]
      ])
    ),
    'hooks.state': Object.fromEntries(
      hooks.map(({ trustKey, trustedHash }) => [trustKey, { trusted_hash: trustedHash }])
    )
  }
}

/**
 * The hooks as `-c` overrides for a terminal, or null when `shell` can't carry them intact: cmd
 * keeps the carets its quoting puts before the `<` and `>` of the trust key, and a PowerShell or
 * cmd command line mangles a TOML basic string (a launcher path with an apostrophe needs one).
 */
export function aeroCodexHookArgs(
  hooks: readonly AeroCodexHook[],
  shell: AgentStartupShell
): string[] | null {
  if (shell === 'cmd') {
    return null
  }
  const parts = hooks.map((hook) => ({
    hook,
    command: codexTomlString(hook.command, shell),
    key: codexTomlString(hook.trustKey, shell)
  }))
  if (parts.some(({ command, key }) => command === null || key === null)) {
    return null
  }
  const state = parts
    .map(({ hook, key }) => `${key}={trusted_hash='${hook.trustedHash}'}`)
    .join(',')
  return [
    ...parts.flatMap(({ hook, command }) => [
      '-c',
      `hooks.${hook.event}=[{hooks=[{type='command',command=${command},timeout=${AERO_HOOK_TIMEOUT_SECONDS}}]}]`
    ]),
    '-c',
    `hooks.state={${state}}`
  ]
}
