import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { CLAUDE_FILE_MENTIONS_OFF } from '../../../shared/aero/aero-claude-file-mentions'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { aeroCredentialFreeEnv } from '../autopilot/aero-autopilot-agent-env'
import { runAeroAutopilotContainedProcess } from '../autopilot/aero-autopilot-process'
import type { AeroSpendRun } from './aero-spend-ledger'

/** `--tools ''` already leaves these out; the denials hold even if a later CLI reads it otherwise. */
const DENIED = [
  'Bash',
  'PowerShell',
  'Edit',
  'Write',
  'NotebookEdit',
  'Read',
  // Covers the files a prompt mentions, which the bare name does not.
  'Read(//**)',
  'Glob',
  'Grep',
  'Task',
  'Agent',
  'Workflow',
  'Skill',
  'WebSearch',
  'WebFetch'
]
const Envelope = lazyZodSchema(() =>
  z.object({
    is_error: z.boolean().optional(),
    result: z.string().optional(),
    total_cost_usd: z.number().nonnegative().optional(),
    structured_output: z.unknown().optional()
  })
)

export type AeroToollessQuestion = {
  prompt: string
  model: string
  effort: 'low' | 'medium'
  /** A JSON schema for `structured_output`; without one the answer is `result`. */
  schema?: string
  timeoutMs: number
  env: NodeJS.ProcessEnv
  signal: AbortSignal
}

const claudeArgs = ({ model, effort, schema }: AeroToollessQuestion, maxUsd: number): string[] => [
  '-p',
  '--output-format',
  'json',
  '--model',
  model,
  '--effort',
  effort,
  '--max-budget-usd',
  String(maxUsd),
  '--no-session-persistence',
  '--setting-sources',
  '',
  '--strict-mcp-config',
  ...(schema === undefined ? [] : ['--json-schema', schema]),
  '--tools',
  '',
  '--disallowedTools',
  ...DENIED
]

/** One paid turn without tools, settings, MCP, logins or a project folder. */
export async function askAeroToollessClaude(
  question: AeroToollessQuestion,
  spend: AeroSpendRun,
  given?: string
): Promise<{ result: string; structured: unknown }> {
  const { prompt, env, signal, timeoutMs } = question
  const program = given ?? (await resolveCliCommandAsync('claude'))
  const scratch = await mkdtemp(join(tmpdir(), 'aero-ask-'))
  try {
    const cwd = join(scratch, 'empty')
    await mkdir(cwd)
    const childEnv = await aeroCredentialFreeEnv(env, scratch)
    signal.throwIfAborted()
    spend.started()
    const result = await runAeroAutopilotContainedProcess({
      program,
      args: claudeArgs(question, spend.maxUsd),
      cwd,
      env: { ...childEnv, ORCA_BACKGROUND_LAUNCH: '1', [CLAUDE_FILE_MENTIONS_OFF]: '1' },
      input: prompt,
      signal,
      timeoutMs,
      maxOutputBytes: 1024 * 1024,
      killOnOutputLimit: true,
      terminationBarrier: 'wait-for-posix-group'
    })
    const envelope = Envelope.safeParse(result.outputTruncated ? null : jsonOf(result.stdout))
    // Also when the answer is refused below: it was paid for.
    spend.report({ usd: envelope.data?.total_cost_usd })
    signal.throwIfAborted()
    if (result.timedOut) {
      throw new Error('Claude did not answer in time')
    }
    if (result.code !== 0 || !envelope.success || envelope.data.is_error) {
      const said = envelope.success ? envelope.data.result : ''
      throw new Error(
        (said || result.stderr).trim().slice(-300) || 'Claude returned no usable answer'
      )
    }
    const { result: said = '', structured_output: structured } = envelope.data
    if (question.schema !== undefined && structured === undefined) {
      throw new Error('Claude returned no usable answer')
    }
    return { result: said, structured }
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
