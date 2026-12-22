import { access, link, mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  claudeDesktopConfigDirs,
  claudeDesktopConfigTexts,
  refreshClaudeDesktopLink,
  type ClaudeDesktopLinkHost
} from '../aero-claude-desktop-link'
import { resolveAeroUpdatePaths } from './aero-update-store'

const MIRROR_DIR_NAME = 'cli-mirror'
/** Agents keep the paths they started with, so an older mirror outlives its build for a while. */
const KEEP_MIRROR_MS = 3 * 24 * 60 * 60 * 1000
/** Parts of the app the CLI never reads, relative to the install folder. */
const SKIPPED = new Set([
  'locales',
  'resources/relay',
  'resources/node-compile-cache',
  'resources/app.asar.unpacked/out/renderer',
  'resources/app.asar.unpacked/out/mobile-web'
])

async function linkTree(source: string, target: string, relative = ''): Promise<void> {
  await mkdir(join(target, relative), { recursive: true })
  for (const entry of await readdir(join(source, relative), { withFileTypes: true })) {
    const path = relative ? `${relative}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (!SKIPPED.has(path)) {
        await linkTree(source, target, path)
      }
    } else if (entry.isFile()) {
      await link(join(source, path), join(target, path))
    }
  }
}

async function removeOldMirrors(
  root: string,
  current: string,
  desktopConfigs: readonly string[]
): Promise<void> {
  for (const name of await readdir(root).catch(() => [])) {
    const path = join(root, name)
    const age = Date.now() - ((await stat(path).catch(() => null))?.mtimeMs ?? Date.now())
    const named = desktopConfigs.some((text) => text.toLowerCase().includes(name.toLowerCase()))
    if (name === current || named || age < KEEP_MIRROR_MS) {
      continue
    }
    // The rename fails while an agent still runs from it, which keeps that mirror whole.
    const doomed = name.startsWith('.') ? path : join(root, `.old-${name}`)
    const free = await rename(path, doomed).then(
      () => true,
      () => name.startsWith('.')
    )
    if (free) {
      await rm(doomed, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/**
 * Moves the Claude Desktop link to the current mirror, then removes the old ones. The configs are read
 * before the move, so the mirror an open Claude Desktop started with survives until a later start.
 */
export async function settleMirrors(
  root: string,
  current: string,
  desktop: ClaudeDesktopLinkHost
): Promise<void> {
  const configs = await claudeDesktopConfigTexts(desktop)
  await refreshClaudeDesktopLink(desktop)
  await removeOldMirrors(root, current, configs)
}

async function buildMirror(launcher: string): Promise<string | null> {
  const commit = typeof ORCA_BUILD_COMMIT === 'string' ? ORCA_BUILD_COMMIT : ''
  const { workDir, installDir } = resolveAeroUpdatePaths(
    process.env,
    process.execPath,
    process.resourcesPath ?? ''
  )
  const inside = join(installDir, 'resources', 'bin', 'orca.exe')
  if (!workDir || !commit || launcher.toLowerCase() !== inside.toLowerCase()) {
    return null
  }
  await access(inside)
  const root = join(workDir, MIRROR_DIR_NAME)
  const name = commit.slice(0, 12)
  const mirrored = join(root, name, 'resources', 'bin', 'orca.exe')
  const exists = (): Promise<boolean> =>
    access(mirrored).then(
      () => true,
      () => false
    )
  if (!(await exists())) {
    const staging = join(root, `.new-${process.pid}-${Date.now()}`)
    try {
      await linkTree(installDir, staging)
      await rename(staging, dirname(dirname(dirname(mirrored))))
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }
  // Ages count from the last run of a build, not from when it was installed.
  await utimes(join(root, name), new Date(), new Date()).catch(() => undefined)
  void claudeDesktopConfigDirs()
    .then((configDirs) =>
      settleMirrors(root, name, {
        configDirs,
        launcher: mirrored,
        userDataPath: getAppEnvironment().getPath('userData'),
        platform: process.platform
      })
    )
    .catch((error: unknown) => console.warn('[aero-update] old CLI mirrors were kept', error))
  return mirrored
}

let mirror: Promise<string | null> | null = null

/**
 * The same CLI run from hard links outside the install folder. An agent's servers live as long as the
 * agent, which outlives the app, and a process running from the install folder blocks every update swap.
 * Falls back to the launcher it was given, as in a dev run.
 */
export async function launcherOutsideInstall(launcher: string): Promise<string> {
  // Packaged Electron only: a dev run (defaultApp) or a plain Node server has no install folder to swap.
  if (process.platform !== 'win32' || !process.versions.electron || process.defaultApp) {
    return launcher
  }
  mirror ??= buildMirror(launcher).catch((error: unknown) => {
    console.warn(
      '[aero-update] CLI mirror unavailable; agents run it from the install folder',
      error
    )
    return null
  })
  return (await mirror) ?? launcher
}
