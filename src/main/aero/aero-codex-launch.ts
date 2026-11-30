import type { CodexStructuredLaunch } from '../codex/structured/session-lifecycle/codex-structured-session-state'
import {
  codexArgsHookKeys,
  codexArgsMcpServerNames
} from '../codex/structured/launch/codex-structured-launch-args'
import { agentOwnMcpServerNames } from '../mcp-servers/agent-own-mcp-server-names'
import {
  composeStructuredLaunch,
  type ComposedStructuredLaunch,
  type StructuredAgentLaunchResolver
} from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { prepareAeroAgentInjection } from './aero-agent-injection'
import { hasAeroAgentData } from './aero-agent-repo'
import { aeroCodexHookThreadConfig } from './aero-codex-hooks'
import { AERO_KNOWLEDGE_SERVER_NAME } from './aero-injection-plugin'

const KNOWLEDGE_KEY = `mcp_servers.${AERO_KNOWLEDGE_SERVER_NAME}`

const isHookEventKey = (key: string): boolean =>
  key.split('.')[0] === 'hooks' && key !== 'hooks.state'

/**
 * What a native chat's threads add for an AeroFortress repo, in the thread's `config` so a shared
 * app-server is not split by it: the `knowledge` server unless the user's config, the launch's
 * `-c` overrides or the host list already name one, and the two hooks with their trust unless the
 * launch sets hooks of its own (both would be the session-flags layer's first of their event).
 * Codex gives each hook the thread's own folder, so the pack and recall are that repo's.
 */
export async function aeroCodexThreadConfig(
  launch: ComposedStructuredLaunch<CodexStructuredLaunch>
): Promise<Record<string, unknown> | null> {
  if (launch.readOnly || !(await hasAeroAgentData(launch.cwd))) {
    return null
  }
  const prepared = await prepareAeroAgentInjection()
  if (!prepared) {
    return null
  }
  const threadConfig = launch.threadConfig ?? {}
  const ownNames = await agentOwnMcpServerNames('codex', { ...launch.env }, launch.cwd).catch(
    (): string[] => []
  )
  const serverTaken =
    ownNames.includes(AERO_KNOWLEDGE_SERVER_NAME) ||
    codexArgsMcpServerNames(launch.args).includes(AERO_KNOWLEDGE_SERVER_NAME) ||
    Object.keys(threadConfig).some((key) => key.startsWith(`${KNOWLEDGE_KEY}.`))
  const hooksTaken =
    codexArgsHookKeys(launch.args).some(isHookEventKey) ||
    Object.keys(threadConfig).some(isHookEventKey)
  const hooks = hooksTaken ? {} : aeroCodexHookThreadConfig(prepared.codexHooks)
  const ownState = threadConfig['hooks.state']
  return {
    ...(serverTaken
      ? {}
      : {
          [`${KNOWLEDGE_KEY}.command`]: prepared.server.command,
          [`${KNOWLEDGE_KEY}.args`]: prepared.server.args
        }),
    ...hooks,
    ...(hooks['hooks.state'] && typeof ownState === 'object' && ownState !== null
      ? { 'hooks.state': { ...ownState, ...(hooks['hooks.state'] as object) } }
      : {})
  }
}

/** `composeStructuredLaunch` for Codex, then the AeroFortress injection; unchanged outside an AeroFortress repo. */
export function composeAeroCodexLaunch(
  ...args: Parameters<typeof composeStructuredLaunch<CodexStructuredLaunch>>
): StructuredAgentLaunchResolver<CodexStructuredLaunch> {
  const resolveLaunch = composeStructuredLaunch(...args)
  return async (request) => {
    const launch = await resolveLaunch(request)
    const added = await aeroCodexThreadConfig(launch).catch((error: unknown) => {
      console.warn('[aero] Codex chat injection skipped; the agent starts without it', error)
      return null
    })
    return added && Object.keys(added).length > 0
      ? { ...launch, threadConfig: { ...launch.threadConfig, ...added } }
      : launch
  }
}
