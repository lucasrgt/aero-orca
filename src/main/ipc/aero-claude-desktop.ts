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
import { thisAppOrcaCliLauncher } from '../cli/launchers/this-app-orca-cli-launcher'
import type { Store } from '../persistence/loading-store/store'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { isFullTrustUIRenderer } from './ui'

const ProjectPath = lazyZodSchema(() => z.string().max(4096).refine(isAbsolute))

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero Claude Desktop sender')
  }
}

async function linkHost(): Promise<ClaudeDesktopLinkHost> {
  const userDataPath = app.getPath('userData')
  return {
    configDirs: await claudeDesktopConfigDirs(),
    launcher: thisAppOrcaCliLauncher(userDataPath),
    userDataPath,
    platform: process.platform
  }
}

/** The link writes another app's config, so only a full-trust window's own click may ask for it. */
export function registerAeroClaudeDesktopHandlers(store: Store): void {
  ipcMain.removeHandler('aeroClaudeDesktop:get')
  ipcMain.handle('aeroClaudeDesktop:get', async (event) => {
    trusted(event)
    return readClaudeDesktopLink(await linkHost())
  })
  ipcMain.removeHandler('aeroClaudeDesktop:link')
  ipcMain.handle('aeroClaudeDesktop:link', async (event, projectPath: unknown) => {
    trusted(event)
    const project = await resolveAuthorizedPath(ProjectPath.parse(projectPath), store)
    if (!(await stat(project)).isDirectory()) {
      throw new Error('The project is not a folder')
    }
    return linkClaudeDesktop(await linkHost(), project)
  })
  ipcMain.removeHandler('aeroClaudeDesktop:unlink')
  ipcMain.handle('aeroClaudeDesktop:unlink', async (event) => {
    trusted(event)
    return unlinkClaudeDesktop(await linkHost())
  })
}
