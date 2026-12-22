import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AERO_RADAR_BOARD_SCHEMA,
  AERO_RADAR_FINDINGS_SCHEMA,
  readAeroRadarReply
} from '../../../shared/aero/radar/aero-radar-answer'
import { radarLine } from '../../../shared/aero/radar/aero-radar-text'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { runAeroAutopilotContainedProcess } from '../autopilot/aero-autopilot-process'

const WEB = ['WebSearch', 'WebFetch']
/** `--tools` already leaves these out; the denials hold even if a later CLI reads it otherwise. */
const DENIED = [
  'Bash',
  'PowerShell',
  'Edit',
  'Write',
  'NotebookEdit',
  'Read',
  'Glob',
  'Grep',
  'Task',
  'Agent',
  'Workflow',
  'Skill',
  'WebFetch(domain:localhost)',
  'WebFetch(domain:127.0.0.1)'
]
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

export type AeroRadarModelInput = {
  prompt: string
  /** Research may search and read the web; the board may use no tool at all. */
  task: 'research' | 'board'
  model: string
  minutes: number
  env: NodeJS.ProcessEnv
  signal: AbortSignal
}

export function aeroRadarClaudeArgs(task: AeroRadarModelInput['task'], model: string): string[] {
  const web = task === 'research'
  return [
    '-p',
    '--output-format',
    'json',
    '--model',
    model,
    '--no-session-persistence',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--json-schema',
    web ? AERO_RADAR_FINDINGS_SCHEMA : AERO_RADAR_BOARD_SCHEMA,
    '--effort',
    'medium',
    '--tools',
    web ? WEB.join(',') : '',
    ...(web ? ['--allowedTools', ...WEB] : []),
    '--disallowedTools',
    ...DENIED,
    ...(web ? [] : WEB)
  ]
}

/** One round's paid call, in an empty folder of its own; its whole process tree ends with it. */
export async function runAeroRadarClaude(
  input: AeroRadarModelInput,
  program?: string
): Promise<{ answer: Record<string, unknown>; costUsd: number | null }> {
  const claude = program ?? (await resolveCliCommandAsync('claude'))
  const cwd = await mkdtemp(join(tmpdir(), 'orca-radar-'))
  try {
    input.signal.throwIfAborted()
    const result = await runAeroAutopilotContainedProcess({
      program: claude,
      args: aeroRadarClaudeArgs(input.task, input.model),
      cwd,
      env: { ...input.env, ORCA_BACKGROUND_LAUNCH: '1' },
      input: input.prompt,
      signal: input.signal,
      timeoutMs: input.minutes * 60_000,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      killOnOutputLimit: true,
      terminationBarrier: 'wait-for-posix-group'
    })
    input.signal.throwIfAborted()
    if (result.timedOut) {
      throw new Error('timeout')
    }
    const reply = result.outputTruncated ? null : readAeroRadarReply(result.stdout)
    if (!reply?.ok) {
      throw new Error(reply?.error || radarLine(result.stderr.slice(-300), 300) || 'no-answer')
    }
    return reply
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {})
  }
}
