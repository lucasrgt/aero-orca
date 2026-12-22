import { access, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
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
import { aeroKnowledgeServer, USER_DATA_ENV } from './aero-injection-plugin'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

const PATH_FLAG = '--path'
const WRITE_ATTEMPTS = 3
/** Claude Desktop's Store app leaves this marker, with the package name after it, where its data used to be. */
const MOVED_AWAY_MARKER = '.user-data-left.'
const SavedEntry = lazyZodSchema(() =>
  z.looseObject({
    command: z.string(),
    args: z.array(z.string()),
    env: z.record(z.string(), z.unknown()).optional()
  })
)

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

const namesIn = (path: string): Promise<string[]> => readdir(path).catch((): string[] => [])

/**
 * Claude Desktop's config folders on this computer: the classic install's and, on Windows, the Store
 * app's own (`Claude-Data`, or the package's private folder in older versions).
 */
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
  const storeDirs = async (parent: string, ...inside: string[]): Promise<string[]> =>
    env.LOCALAPPDATA
      ? (await namesIn(join(env.LOCALAPPDATA, parent)))
          .filter((name) => name.toLowerCase().startsWith('claude_'))
          .map((name) => join(env.LOCALAPPDATA!, parent, name, ...inside))
      : []
  const dirs = [
    ...(env.APPDATA ? [join(env.APPDATA, 'Claude')] : []),
    ...(await storeDirs('Claude-Data')),
    ...(await storeDirs('Packages', 'LocalCache', 'Roaming', 'Claude'))
  ]
  const left = await Promise.all(
    dirs.map(async (dir) => (await namesIn(dir)).some((name) => name.startsWith(MOVED_AWAY_MARKER)))
  )
  return dirs.filter((_dir, index) => !left[index])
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

/** The `--path` argument, in either spelling the CLI takes. */
function pathArgument(
  args: readonly string[]
): { at: number; length: number; value: string | null } | null {
  const at = args.findIndex((arg) => arg === PATH_FLAG || arg.startsWith(`${PATH_FLAG}=`))
  if (at === -1) {
    return null
  }
  return args[at] === PATH_FLAG
    ? { at, length: 2, value: args[at + 1] ?? null }
    : { at, length: 1, value: args[at]!.slice(PATH_FLAG.length + 1) }
}

const linkedProject = (entry: unknown): string | null =>
  pathArgument(SavedEntry.safeParse(entry).data?.args ?? [])?.value ?? null

/** Where the arguments after `aero mcp` start; -1 when the entry does not run it. */
const ownArgsStart = (args: readonly string[]): number => {
  const at = args.findIndex((arg, index) => arg === 'aero' && args[index + 1] === 'mcp')
  return at === -1 ? -1 : at + 2
}

/** `fresh` over the saved entry: the user's own arguments (`--read-only`), env and keys stay. */
function keepingEdits(saved: unknown, fresh: ClaudeDesktopServer): ClaudeDesktopServer {
  const entry = SavedEntry.safeParse(saved).data
  if (!entry) {
    return fresh
  }
  const start = ownArgsStart(entry.args)
  const own = start === -1 ? [] : entry.args.slice(start)
  const path = pathArgument(own)
  const freshStart = ownArgsStart(fresh.args)
  const project = fresh.args.slice(freshStart)
  const args = path
    ? [...own.slice(0, path.at), ...project, ...own.slice(path.at + path.length)]
    : [...project, ...own]
  return {
    ...entry,
    command: fresh.command,
    args: [...fresh.args.slice(0, freshStart), ...args],
    env: { ...entry.env, ...fresh.env }
  }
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
      linked.every((entry) =>
        isDeepStrictEqual(entry, keepingEdits(entry, serverFor(host, launcher, projectPath)))
      ),
    ...(malformedFile ? { malformedFile } : {})
  }
}

/**
 * Writes one config through Orca's agent-config writer: atomic, `.bak` first, never over a newer save.
 * `entryFor` decides from the entry about to be replaced; undefined leaves the file alone.
 */
async function writeEntry(
  file: string,
  entryFor: (saved: unknown) => ClaudeDesktopServer | null | undefined
): Promise<boolean> {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    const before = await readAgentConfigText(file)
    const entry = entryFor(readAeroClaudeDesktopEntry(before, file))
    if (entry === undefined || (before === null && entry === null)) {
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
  entryFor: (saved: unknown) => ClaudeDesktopServer | null
): Promise<AeroClaudeDesktopFailure | undefined> {
  const files = await configFiles(host)
  if (files.length === 0) {
    return 'not-installed'
  }
  try {
    // Every file is checked before the first write, so a bad one leaves them all as they were.
    for (const file of files) {
      const text = await readAgentConfigText(file)
      withAeroClaudeDesktopEntry(text, file, entryFor(readAeroClaudeDesktopEntry(text, file)))
    }
    for (const file of files) {
      if (!(await writeEntry(file, entryFor))) {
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
    runnable
      ? await applyEntry(host, (saved) =>
          keepingEdits(saved, serverFor(host, launcher, projectPath))
        )
      : 'no-launcher'
  )
}

/** Takes out Aero Orca's entry, and only that. */
export async function unlinkClaudeDesktop(
  host: ClaudeDesktopLinkHost
): Promise<AeroClaudeDesktopResult> {
  return resultOf(host, await applyEntry(host, () => null))
}

/**
 * Points this profile's own entry at the host's launcher and changes nothing else in it, so the link
 * follows the app through updates. Writes nothing when unlinked, already current, malformed or being saved.
 */
export async function refreshClaudeDesktopLink(host: ClaudeDesktopLinkHost): Promise<void> {
  const { launcher } = host
  if (launcher === null) {
    return
  }
  for (const file of await configFiles(host)) {
    await writeEntry(file, (saved) => {
      const entry = SavedEntry.safeParse(saved).data
      // A command that is not the launcher itself is the user's own wrapper, left alone.
      return entry &&
        basename(entry.command) === basename(launcher) &&
        ownArgsStart(entry.args) === 2 &&
        entry.env?.[USER_DATA_ENV] === host.userDataPath
        ? { ...entry, command: launcher }
        : undefined
    }).catch((error: unknown) => {
      console.warn('[aero] the Claude Desktop link was left as it was', error)
    })
  }
}

/** Each Claude Desktop config as text, malformed ones included; rejects when one cannot be read. */
export async function claudeDesktopConfigTexts(host: ClaudeDesktopLinkHost): Promise<string[]> {
  const texts = await Promise.all(
    (await configFiles(host)).map((file) => readAgentConfigText(file, { recoverHeld: false }))
  )
  return texts.filter((text) => text !== null)
}
