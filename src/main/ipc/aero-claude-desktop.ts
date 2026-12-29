import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import {
  claudeDesktopConfigDirs,
  linkClaudeDesktop,
  readClaudeDesktopLink,
  unlinkClaudeDesktop,
  type ClaudeDesktopLinkHost
} from '../aero/aero-claude-desktop-link'
import { withProjects } from '../aero/aero-claude-desktop-project'
import { launcherOutsideInstall } from '../aero/updates/aero-cli-mirror'
import { thisAppOrcaCliLauncher } from '../cli/launchers/this-app-orca-cli-launcher'
import type {
  AeroClaudeDesktopResult,
  AeroClaudeDesktopState
} from '../../shared/aero/aero-claude-desktop'
import type { Store } from '../persistence/loading-store/store'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'
import { isFullTrustUIRenderer } from './ui'

const ProjectPath = lazyZodSchema(() => z.string().max(4096).refine(isAbsolute))

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero Claude Desktop sender')
  }
}

async function linkHost(): Promise<ClaudeDesktopLinkHost> {
  const userDataPath = app.getPath('userData')
  const installed = thisAppOrcaCliLauncher(userDataPath)
  return {
    configDirs: await claudeDesktopConfigDirs(),
    // Claude Desktop keeps the server running, which from the install folder would block every update.
    launcher: installed && (await launcherOutsideInstall(installed)),
    userDataPath,
    platform: process.platform
  }
}

/** The link writes another app's config, so only a full-trust window's own click may ask for it. */
export function registerAeroClaudeDesktopHandlers(store: Store): void {
  const forSettings = async (
    host: ClaudeDesktopLinkHost,
    state: AeroClaudeDesktopState
  ): Promise<AeroClaudeDesktopState> => {
    // Still the installed launcher: this build has no mirror to run the server from.
    const blocksUpdates =
      host.platform === 'win32' &&
      app.isPackaged &&
      host.launcher === thisAppOrcaCliLauncher(host.userDataPath)
    return {
      ...(await withProjects(state, store.getRepos(), host.configDirs)),
      ...(blocksUpdates ? { blocksUpdates } : {})
    }
  }
  const change = async (
    run: (host: ClaudeDesktopLinkHost) => Promise<AeroClaudeDesktopResult>
  ): Promise<AeroClaudeDesktopResult> => {
    const host = await linkHost()
    const result = await run(host)
    return { ...result, state: await forSettings(host, result.state) }
  }
  ipcMain.removeHandler('aeroClaudeDesktop:get')
  ipcMain.handle('aeroClaudeDesktop:get', async (event) => {
    trusted(event)
    const host = await linkHost()
    return forSettings(host, await readClaudeDesktopLink(host))
  })
  ipcMain.removeHandler('aeroClaudeDesktop:link')
  ipcMain.handle('aeroClaudeDesktop:link', async (event, projectPath: unknown) => {
    trusted(event)
    const project = await resolveAuthorizedPath(ProjectPath.parse(projectPath), store)
    if (!(await stat(project)).isDirectory()) {
      throw new Error('The project is not a folder')
    }
    return change((host) => linkClaudeDesktop(host, project))
  })
  ipcMain.removeHandler('aeroClaudeDesktop:unlink')
  ipcMain.handle('aeroClaudeDesktop:unlink', async (event) => {
    trusted(event)
    return change(unlinkClaudeDesktop)
  })
}
