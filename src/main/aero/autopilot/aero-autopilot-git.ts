import { devNull } from 'node:os'
import { runProcess } from '@orca/process-host'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import {
  normalizeAeroAutopilotTestPath,
  type AeroAutopilotTestFile
} from '../../../shared/aero/aero-autopilot-proof'

const GIT_NULL_FILE = process.platform === 'win32' ? 'NUL' : devNull

export function aeroAutopilotGitEnvironment(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
  )
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: GIT_NULL_FILE,
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_LITERAL_PATHSPECS: '1'
  }
}

export async function runAeroAutopilotGit(
  root: string,
  args: readonly string[],
  input?: string
): Promise<string> {
  const result = await runProcess({
    input,
    program: await resolveCliCommandAsync('git'),
    args: [
      '-C',
      root,
      '-c',
      `core.hooksPath=${GIT_NULL_FILE}`,
      '-c',
      'core.fsmonitor=false',
      '-c',
      'protocol.ext.allow=never',
      '-c',
      'credential.helper=',
      ...args
    ],
    env: aeroAutopilotGitEnvironment(),
    timeoutMs: 120_000,
    maxOutputBytes: 16 * 1024 * 1024,
    killOnOutputLimit: true,
    terminationBarrier: 'wait-for-posix-group'
  })
  if (result.code !== 0 || result.timedOut || result.outputTruncated) {
    throw new Error(
      `Autopilot git ${args[0]} failed: ${result.timedOut ? 'timeout' : result.stderr.slice(-2000)}`
    )
  }
  return result.stdout
}

export async function resolveAeroAutopilotCommit(root: string, revision: string): Promise<string> {
  if (
    !revision ||
    revision.startsWith('-') ||
    [...revision].some((char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)
  ) {
    throw new Error('Autopilot requires a plain Git revision')
  }
  const sha = (
    await runAeroAutopilotGit(root, ['rev-parse', '--verify', `${revision}^{commit}`])
  ).trim()
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) {
    throw new Error('Git did not return a full commit object ID')
  }
  return sha
}

export async function readAeroAutopilotTestFile(
  root: string,
  sha: string,
  given: string
): Promise<AeroAutopilotTestFile> {
  const path = normalizeAeroAutopilotTestPath(given)
  const listing = await runAeroAutopilotGit(root, ['ls-tree', '-l', '-z', sha, '--', path])
  const entry = listing.split('\0').filter(Boolean)
  if (entry.length === 0) {
    return { kind: 'missing' }
  }
  const match = /^(\d+) (\w+) ([a-f0-9]+)\s+(\d+|-)\t([^\0]+)$/.exec(entry[0])
  if (entry.length !== 1 || !match || match[5] !== path) {
    throw new Error('Git returned an unexpected test file entry')
  }
  if (match[2] !== 'blob' || !['100644', '100755'].includes(match[1])) {
    return { kind: 'not-regular' }
  }
  if (Number(match[4]) > 200 * 1024) {
    return { kind: 'too-large' }
  }
  return { kind: 'text', text: await runAeroAutopilotGit(root, ['cat-file', 'blob', match[3]]) }
}

export async function readAeroAutopilotGitFacts(root: string, base: string, head: string) {
  const ancestry = (await runAeroAutopilotGit(root, ['merge-base', base, head])).trim()
  if (ancestry !== base) {
    throw new Error('the candidate does not descend from the pinned base commit')
  }
  const count = (
    await runAeroAutopilotGit(root, ['rev-list', '--count', `${base}..${head}`])
  ).trim()
  if (!/^\d+$/.test(count) || Number(count) === 0) {
    throw new Error('the candidate has no commits beyond the pinned base')
  }
  const dirty = await runAeroAutopilotGit(root, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--ignore-submodules=none'
  ])
  const changed = (
    await runAeroAutopilotGit(root, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--name-only',
      '-z',
      base,
      head
    ])
  )
    .split('\0')
    .filter(Boolean)
  return { commits: Number(count), clean: dirty === '', changed }
}
