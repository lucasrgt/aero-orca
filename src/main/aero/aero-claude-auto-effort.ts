import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { quotePosixShellDoubleQuotedApostrophe } from '../../shared/shell/launch/shell-argument-quoting'
import { AERO_AUTO_EFFORT } from '../../shared/aero/aero-auto-effort'
import type { AgentSessionExecutionOptions } from '../../shared/agent-session/options/protocol/agent-session-execution-options'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isPromptCommand } from '../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import { buildClaudeChildProcessEnv } from '../claude/child-process/claude-child-process-environment'
import { withoutRejectedClaudeApiKey } from '../claude/configuration/claude-rejected-api-key'
import {
  claudeConfigDirEnvPatch,
  withoutInheritedClaudeConfigDir
} from '../claude/structured/launch/claude-config-dir-pin'
import type { ClaudeStructuredLaunch } from '../claude/structured/launch/claude-structured-launch-resolution'
import { runGenerationRequest } from '../text-generation/agent-generation-request'
import { spawnSourceControlAgent } from '../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../text-generation/execution/source-control-generation-lanes'
import { createAeroAutoEffort, type AeroEffortJudgeRun } from './aero-auto-effort'

type JudgeLaunch = Pick<ClaudeStructuredLaunch, 'claudeConfigDir' | 'env' | 'envToDelete'> & {
  command: string
}

/** Each chat's latest launch: the judge runs as that chat's Claude, on its account. */
const launches = new Map<string, JudgeLaunch>()

// The judge reads the user's own words, so it runs tool-free (the dictation-cleanup task shape).
const JUDGE_OPERATION = 'dictation-cleanup'
// A private folder (0700) per process, so the judge reads no project and no planted settings.
let folder: Promise<string> | undefined
function judgeFolder(): Promise<string> {
  folder ??= mkdtemp(join(tmpdir(), 'orca-effort-judge-')).catch((error: unknown) => {
    folder = undefined
    throw error
  })
  return folder
}

/** Rebuilt per run, as the chat spawn builds it: a rejected API key is never billed. */
function judgeEnv(launch: JudgeLaunch): Promise<Record<string, string>> {
  return withoutRejectedClaudeApiKey(
    buildClaudeChildProcessEnv(
      { ...launch.env, ...claudeConfigDirEnvPatch(launch.claudeConfigDir, { env: launch.env }) },
      {
        inheritedEnv: withoutInheritedClaudeConfigDir(process.env),
        envToDelete: launch.envToDelete
      }
    )
  )
}

const runClaudeEffortJudge: AeroEffortJudgeRun = async ({
  sessionId,
  prompt,
  timeoutMs,
  signal
}) => {
  const launch = launches.get(sessionId)
  if (!launch) {
    return null
  }
  const [cwd, env] = await Promise.all([judgeFolder(), judgeEnv(launch)])
  const laneId = randomUUID()
  const cancel = () => cancelLocalGeneration(JUDGE_OPERATION, cwd, laneId)
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const result = await runGenerationRequest({
      params: { agentId: 'claude', model: 'haiku', agentCommandOverride: launch.command },
      prompt,
      target: { kind: 'local', cwd, env, laneId },
      operation: JUDGE_OPERATION,
      spawnAgent: spawnSourceControlAgent,
      shouldExecute: () => signal?.aborted !== true,
      timeoutMs
    })
    return result.success ? result.rawOutput : null
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

const autoEffort = createAeroAutoEffort({
  run: runClaudeEffortJudge,
  account: (sessionId) => launches.get(sessionId)?.claudeConfigDir
})

/** What Auto runs this chat on, for display. */
export const aeroClaudeAutoEffortShown = autoEffort.shown

/** The effort the provider confirmed, else what Auto runs this chat on. */
export function aeroClaudeEffortReported(
  projected: { confirmed?: readonly string[]; effort?: string } | undefined,
  sessionId: string,
  saved: string | undefined
): string | undefined {
  return projected?.confirmed?.includes('effort')
    ? projected.effort
    : aeroClaudeAutoEffortShown(sessionId, saved)
}

/** A released or closed chat keeps no launch or pick. */
export function forgetAeroClaudeAutoEffort(sessionId: string): void {
  launches.delete(sessionId)
  autoEffort.forget(sessionId)
}

/** Launch and resume carry no `auto`: the chat's last pick, else the fallback, goes on argv. */
export function aeroClaudeLaunchOptions(
  sessionId: string,
  launch: ClaudeStructuredLaunch,
  saved: Readonly<Record<string, string>> | undefined
): Readonly<Record<string, string>> | undefined {
  launches.set(sessionId, {
    command: [launch.pathToClaudeCodeExecutable, ...(launch.prefixArgs ?? [])]
      .map(quotePosixShellDoubleQuotedApostrophe)
      .join(' '),
    claudeConfigDir: launch.claudeConfigDir,
    env: launch.env,
    envToDelete: launch.envToDelete
  })
  const effort = autoEffort.concrete(sessionId, saved?.effort)
  return saved && effort !== undefined && effort !== saved.effort ? { ...saved, effort } : saved
}

function judgedText(body: AgentJournalMessageItem): string {
  if (isPromptCommand(body)) {
    return ''
  }
  const text = body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
  const images = body.blocks.filter((block) => block.type === 'image-ref').length
  return [...text, ...(images > 0 ? [`[${images} image(s) attached]`] : [])].join('\n')
}

/** A new turn's choices with Auto resolved from what the person typed; commands keep the pick.
 *  A CLI that cannot change effort live keeps its launch level, so nothing is judged. */
export async function aeroClaudeMessageOptions(
  input: {
    sessionId: string
    body: AgentJournalMessageItem
    typedBody?: AgentJournalMessageItem
    signal?: AbortSignal
  },
  takesFlagSettings: () => Promise<boolean>,
  options: AgentSessionExecutionOptions | undefined
): Promise<AgentSessionExecutionOptions | undefined> {
  if (options?.effort !== AERO_AUTO_EFFORT) {
    return options
  }
  if (!(await takesFlagSettings())) {
    const { effort: _auto, ...rest } = options
    return rest
  }
  const effort = await autoEffort.resolve({
    sessionId: input.sessionId,
    text: judgedText(input.typedBody ?? input.body),
    signal: input.signal
  })
  return { ...options, effort }
}
