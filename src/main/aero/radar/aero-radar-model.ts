import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE_FILE_MENTIONS_OFF } from '../../../shared/aero/aero-claude-file-mentions'
import {
  AERO_RADAR_BOARD_SCHEMA,
  AERO_RADAR_FINDINGS_SCHEMA,
  readAeroRadarReply
} from '../../../shared/aero/radar/aero-radar-answer'
import { radarLine } from '../../../shared/aero/radar/aero-radar-text'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import type { AeroSpendRun } from '../autonomy/aero-spend-ledger'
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
  // A file named with `@` in the prompt is attached whatever `Read` alone says; this rule stops it.
  'Read(//**)',
  'Glob',
  'Grep',
  'Task',
  'Agent',
  'Workflow',
  'Skill'
]
/** Hosts of this machine and its network. No public name ends in a number, so that is an IPv4 address;
 *  the CLI itself refuses names without a dot, IPv6 addresses included. */
const PRIVATE_HOSTS = [
  ...Array.from({ length: 256 }, (_, last) => `*.${last}`),
  ...['localhost', '*.localhost', '*.local', '*.internal', '*.lan', '*.home.arpa'].flatMap(
    (name) => [name, `${name}.`]
  )
]
/** In a file, because this many rules do not fit the command line of a Windows `.cmd`. */
const SETTINGS = JSON.stringify({
  permissions: { deny: PRIVATE_HOSTS.map((host) => `WebFetch(domain:${host})`) }
})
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

export function aeroRadarClaudeArgs(
  task: AeroRadarModelInput['task'],
  model: string,
  settingsFile: string,
  maxUsd: number
): string[] {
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
    '--settings',
    settingsFile,
    '--strict-mcp-config',
    '--json-schema',
    web ? AERO_RADAR_FINDINGS_SCHEMA : AERO_RADAR_BOARD_SCHEMA,
    '--effort',
    'medium',
    '--max-budget-usd',
    maxUsd.toFixed(2),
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
  spend: AeroSpendRun,
  program?: string
): Promise<{ answer: Record<string, unknown>; costUsd: number | null }> {
  const claude = program ?? (await resolveCliCommandAsync('claude'))
  const root = await mkdtemp(join(tmpdir(), 'orca-radar-'))
  const cwd = join(root, 'work')
  const settingsFile = join(root, 'settings.json')
  try {
    await mkdir(cwd)
    await writeFile(settingsFile, SETTINGS)
    input.signal.throwIfAborted()
    spend.started()
    const result = await runAeroAutopilotContainedProcess({
      program: claude,
      args: aeroRadarClaudeArgs(input.task, input.model, settingsFile, spend.maxUsd),
      cwd,
      env: {
        ...input.env,
        ORCA_BACKGROUND_LAUNCH: '1',
        [CLAUDE_FILE_MENTIONS_OFF]: '1'
      },
      input: input.prompt,
      signal: input.signal,
      timeoutMs: input.minutes * 60_000,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      killOnOutputLimit: true,
      terminationBarrier: 'wait-for-posix-group'
    })
    const reply = result.outputTruncated ? null : readAeroRadarReply(result.stdout)
    if (reply && reply.costUsd !== null) {
      spend.report({ usd: reply.costUsd })
    }
    input.signal.throwIfAborted()
    if (result.timedOut) {
      throw new Error('timeout')
    }
    if (!reply?.ok) {
      throw new Error(reply?.error || radarLine(result.stderr.slice(-300), 300) || 'no-answer')
    }
    return reply
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}
