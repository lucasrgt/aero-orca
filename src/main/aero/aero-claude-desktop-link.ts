import { access, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type {
  AeroClaudeDesktopFailure,
  AeroClaudeDesktopResult,
  AeroClaudeDesktopState
} from '../../shared/aero/aero-claude-desktop'
import {
  createAgentConfig,
  readAgentConfigText,
  writeAgentConfigIfUnchanged
} from '../mcp-servers/agent-configs/agent-config-file-write'
import {
  CLAUDE_DESKTOP_CONFIG_FILE,
  ClaudeDesktopConfigError,
  readAeroClaudeDesktopEntry,
  withAeroClaudeDesktopEntry,
  type ClaudeDesktopServer
} from './aero-claude-desktop-config'
import { aeroKnowledgeServer } from './aero-injection-plugin'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

const PATH_FLAG = '--path'
const WRITE_ATTEMPTS = 3
const EntryArgs = lazyZodSchema(() => z.looseObject({ args: z.array(z.string()) }))

export type ClaudeDesktopLinkHost = {
  /** Where Claude Desktop may keep its config; only folders that exist are read or written. */
  configDirs: readonly string[]
  /** This app's `orca` launcher; null when it has none. */
  launcher: string | null
  userDataPath: string
  platform: NodeJS.Platform
}

const isDirectory = (path: string): Promise<boolean> =>
  stat(path).then(
    (entry) => entry.isDirectory(),
    () => false
  )

/** Claude Desktop's config folders on this computer: the classic install's and, on Windows, the Store app's own. */
export async function claudeDesktopConfigDirs(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): Promise<string[]> {
  if (platform === 'darwin') {
    return [join(homedir(), 'Library', 'Application Support', 'Claude')]
  }
  if (platform !== 'win32') {
    return [join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Claude')]
  }
  const packages = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Packages') : null
  const names = packages ? await readdir(packages).catch((): string[] => []) : []
  return [
    ...(env.APPDATA ? [join(env.APPDATA, 'Claude')] : []),
    ...names
      .filter((name) => name.startsWith('Claude_'))
      .map((name) => join(packages!, name, 'LocalCache', 'Roaming', 'Claude'))
  ]
}

async function configFiles(host: ClaudeDesktopLinkHost): Promise<string[]> {
  const present = await Promise.all(host.configDirs.map(isDirectory))
  return host.configDirs
    .filter((_dir, index) => present[index])
    .map((dir) => join(dir, CLAUDE_DESKTOP_CONFIG_FILE))
}

function serverFor(
  host: ClaudeDesktopLinkHost,
  launcher: string,
  projectPath: string
): ClaudeDesktopServer {
  const { command, args, env } = aeroKnowledgeServer(
    launcher,
    host.platform,
    [PATH_FLAG, projectPath],
    host.userDataPath
  )
  return { command, args, ...(env ? { env } : {}) }
}

function linkedProject(entry: unknown): string | null {
  const args = EntryArgs.safeParse(entry).data?.args ?? []
  const flag = args.indexOf(PATH_FLAG)
  return flag === -1 ? null : (args[flag + 1] ?? null)
}

export async function readClaudeDesktopLink(
  host: ClaudeDesktopLinkHost
): Promise<AeroClaudeDesktopState> {
  const files = await configFiles(host)
  const entries: unknown[] = []
  let malformedFile: string | undefined
  for (const file of files) {
    try {
      entries.push(
        readAeroClaudeDesktopEntry(await readAgentConfigText(file, { recoverHeld: false }), file)
      )
    } catch (error) {
      if (!(error instanceof ClaudeDesktopConfigError)) {
        throw error
      }
      malformedFile ??= file
    }
  }
  const linked = entries.filter((entry) => entry !== undefined)
  const projectPath = linkedProject(linked[0])
  const { launcher } = host
  return {
    installed: files.length > 0,
    linked: linked.length > 0,
    projectPath,
    current:
      projectPath !== null &&
      launcher !== null &&
      linked.length === files.length &&
      linked.every((entry) => isDeepStrictEqual(entry, serverFor(host, launcher, projectPath))),
    ...(malformedFile ? { malformedFile } : {})
  }
}

/** Writes one config through Orca's agent-config writer: atomic, `.bak` first, never over a newer save. */
async function writeEntry(file: string, entry: ClaudeDesktopServer | null): Promise<boolean> {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    const before = await readAgentConfigText(file)
    if (before === null && entry === null) {
      return true
    }
    const after = withAeroClaudeDesktopEntry(before, file, entry)
    if (
      after === before ||
      (before === null
        ? await createAgentConfig(file, after)
        : await writeAgentConfigIfUnchanged(file, after, before))
    ) {
      return true
    }
  }
  return false
}

async function applyEntry(
  host: ClaudeDesktopLinkHost,
  entry: ClaudeDesktopServer | null
): Promise<AeroClaudeDesktopFailure | undefined> {
  const files = await configFiles(host)
  if (files.length === 0) {
    return 'not-installed'
  }
  try {
    // Every file is checked before the first write, so a bad one leaves them all as they were.
    for (const file of files) {
      withAeroClaudeDesktopEntry(await readAgentConfigText(file), file, entry)
    }
    for (const file of files) {
      if (!(await writeEntry(file, entry))) {
        return 'busy'
      }
    }
    return undefined
  } catch (error) {
    if (error instanceof ClaudeDesktopConfigError) {
      return 'malformed'
    }
    throw error
  }
}

async function resultOf(
  host: ClaudeDesktopLinkHost,
  failure: AeroClaudeDesktopFailure | undefined
): Promise<AeroClaudeDesktopResult> {
  return { state: await readClaudeDesktopLink(host), ...(failure ? { failure } : {}) }
}

/** Registers Aero Orca's knowledge server for `projectPath`; Claude Desktop reads it when it next starts. */
export async function linkClaudeDesktop(
  host: ClaudeDesktopLinkHost,
  projectPath: string
): Promise<AeroClaudeDesktopResult> {
  const { launcher } = host
  const runnable =
    launcher !== null &&
    (await access(launcher).then(
      () => true,
      () => false
    ))
  return resultOf(
    host,
    runnable ? await applyEntry(host, serverFor(host, launcher, projectPath)) : 'no-launcher'
  )
}

/** Takes out Aero Orca's entry, and only that. */
export async function unlinkClaudeDesktop(
  host: ClaudeDesktopLinkHost
): Promise<AeroClaudeDesktopResult> {
  return resultOf(host, await applyEntry(host, null))
}
