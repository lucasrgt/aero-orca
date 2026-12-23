import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE_FILE_MENTIONS_OFF } from '../../../shared/aero/aero-claude-file-mentions'
import {
  AERO_RADAR_BOARD_SCHEMA,
  AERO_RADAR_FINDINGS_SCHEMA,
  AERO_RADAR_PILOT_SCHEMA,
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
/** What a pilot may use in its folder. Nothing it writes is ever run. */
const PILOT_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', ...WEB]
/** Public names that resolve to this machine or to the address written in them. */
const LOCAL_DNS = [
  'localtest.me',
  'lvh.me',
  'vcap.me',
  'fuf.me',
  'lacolhost.com',
  'localho.st',
  'local.gd',
  'localhost.direct',
  'lndo.site',
  'ddev.site',
  'traefik.me',
  'nip.io',
  'sslip.io',
  'xip.io',
  'backname.io',
  'rbndr.us',
  '1u.ms'
]
/** Hosts of this machine and its network. Rules see names, not addresses, so they cannot cover every
 *  public name that points here, only the well-known ones. No public name ends in a number, so that
 *  is an IPv4 address; the CLI itself refuses names without a dot, IPv6 addresses included. */
const PRIVATE_HOSTS = [
  ...Array.from({ length: 256 }, (_, last) => `*.${last}`),
  ...[
    'localhost',
    '*.localhost',
    '*.local',
    '*.internal',
    '*.lan',
    '*.home.arpa',
    ...LOCAL_DNS.flatMap((name) => [name, `*.${name}`])
  ].flatMap((name) => [name, `${name}.`])
]
/** In a file, because this many rules do not fit the command line of a Windows `.cmd`. */
const SETTINGS = JSON.stringify({
  permissions: { deny: PRIVATE_HOSTS.map((host) => `WebFetch(domain:${host})`) }
})
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

export type AeroRadarModelInput = {
  prompt: string
  /** Research may search and read the web, a pilot may also write files in its own folder, and the
   *  board may use no tool at all. */
  task: 'research' | 'board' | 'pilot'
  /** The folder of a pilot; the others get an empty one that goes away. */
  folder?: string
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
  const web = task !== 'board'
  const pilot = task === 'pilot'
  const schema = pilot ? AERO_RADAR_PILOT_SCHEMA : AERO_RADAR_FINDINGS_SCHEMA
  const tools = pilot ? PILOT_TOOLS : WEB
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
    web ? schema : AERO_RADAR_BOARD_SCHEMA,
    '--effort',
    'medium',
    '--max-budget-usd',
    maxUsd.toFixed(2),
    '--tools',
    web ? tools.join(',') : '',
    // Keeps the file tools inside the working folder; a CLI that does not know it fails the pilot.
    ...(pilot ? ['--restricted', '--safe-mode', '--permission-mode', 'acceptEdits'] : []),
    ...(web ? ['--allowedTools', ...WEB] : []),
    '--disallowedTools',
    ...(pilot ? DENIED.filter((rule) => !PILOT_TOOLS.includes(rule.split('(')[0])) : DENIED),
    ...(web ? [] : WEB)
  ]
}

/** The paths, network settings and login a pilot's CLI needs. Every other variable may be a secret. */
const PILOT_ENV =
  /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|USERPROFILE|USERNAME|USER|LOGNAME|SHELL|HOME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|PROGRAMW6432|TEMP|TMP|TMPDIR|LANG|LC_ALL|TERM|(HTTP|HTTPS|NO|ALL)_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS|XDG_CONFIG_HOME|(ANTHROPIC|CLAUDE)_.*)$/i

export const aeroRadarPilotEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name]) => PILOT_ENV.test(name)))

/** One round's paid call, in a folder of its own; its whole process tree ends with it. */
export async function runAeroRadarClaude(
  input: AeroRadarModelInput,
  spend: AeroSpendRun,
  program?: string
): Promise<{ answer: Record<string, unknown>; costUsd: number | null }> {
  const claude = program ?? (await resolveCliCommandAsync('claude'))
  const root = await mkdtemp(join(tmpdir(), 'orca-radar-'))
  const cwd = input.folder ?? join(root, 'work')
  const settingsFile = join(root, 'settings.json')
  try {
    if (input.folder === undefined) {
      await mkdir(cwd)
    }
    await writeFile(settingsFile, SETTINGS)
    input.signal.throwIfAborted()
    spend.started()
    const result = await runAeroAutopilotContainedProcess({
      program: claude,
      args: aeroRadarClaudeArgs(input.task, input.model, settingsFile, spend.maxUsd),
      cwd,
      env: {
        ...(input.task === 'pilot' ? aeroRadarPilotEnv(input.env) : input.env),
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
