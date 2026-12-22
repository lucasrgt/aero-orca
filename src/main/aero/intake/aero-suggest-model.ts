import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { CLAUDE_FILE_MENTIONS_OFF } from '../../../shared/aero/aero-claude-file-mentions'
import { AERO_SUGGEST_TIMEOUT_MS } from '../../../shared/aero/intake/aero-suggest-gate'
import { AERO_SUGGEST_SCHEMA } from '../../../shared/aero/intake/aero-suggest-plan'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { aeroCredentialFreeEnv } from '../autopilot/aero-autopilot-agent-env'
import { runAeroAutopilotContainedProcess } from '../autopilot/aero-autopilot-process'

const MODEL = 'haiku'
const MAX_USD = 0.5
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
    structured_output: z.unknown()
  })
)

export type AeroSuggestQuestion = { prompt: string; env: NodeJS.ProcessEnv; signal: AbortSignal }

export const aeroSuggestClaudeArgs = (): string[] => [
  '-p',
  '--output-format',
  'json',
  '--model',
  MODEL,
  '--effort',
  'low',
  '--max-budget-usd',
  String(MAX_USD),
  '--no-session-persistence',
  '--setting-sources',
  '',
  '--strict-mcp-config',
  '--json-schema',
  AERO_SUGGEST_SCHEMA,
  '--tools',
  '',
  '--disallowedTools',
  ...DENIED
]

/**
 * The only paid call of the suggestions: one turn without tools, settings, MCP, logins or a project
 * folder. A dollar reservation belongs around this function's process.
 */
export async function askAeroSuggestions(
  { prompt, env, signal }: AeroSuggestQuestion,
  given?: string
): Promise<unknown> {
  const program = given ?? (await resolveCliCommandAsync('claude'))
  const scratch = await mkdtemp(join(tmpdir(), 'aero-suggest-'))
  try {
    const cwd = join(scratch, 'empty')
    await mkdir(cwd)
    const childEnv = await aeroCredentialFreeEnv(env, scratch)
    signal.throwIfAborted()
    const result = await runAeroAutopilotContainedProcess({
      program,
      args: aeroSuggestClaudeArgs(),
      cwd,
      env: { ...childEnv, ORCA_BACKGROUND_LAUNCH: '1', [CLAUDE_FILE_MENTIONS_OFF]: '1' },
      input: prompt,
      signal,
      timeoutMs: AERO_SUGGEST_TIMEOUT_MS,
      maxOutputBytes: 1024 * 1024,
      killOnOutputLimit: true,
      terminationBarrier: 'wait-for-posix-group'
    })
    signal.throwIfAborted()
    if (result.timedOut) {
      throw new Error('Claude did not answer in time')
    }
    const envelope = Envelope.safeParse(result.outputTruncated ? null : jsonOf(result.stdout))
    if (result.code !== 0 || !envelope.success || envelope.data.is_error) {
      const said = envelope.success ? envelope.data.result : ''
      throw new Error(
        (said || result.stderr).trim().slice(-300) || 'Claude returned no usable answer'
      )
    }
    return envelope.data.structured_output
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
