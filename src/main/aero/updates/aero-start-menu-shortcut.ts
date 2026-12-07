import { app, shell } from 'electron'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { checkAeroInstallFolder, resolveAeroUpdatePaths } from './aero-update-store'
import {
  AERO_APP_ID,
  AERO_START_MENU_SHORTCUT_NAME
} from '../../../shared/aero/updates/aero-update-identity'

type ShortcutDetails = {
  target?: string
  cwd?: string
  appUserModelId?: string
}

export type AeroShortcutWant = { target: string; cwd: string; appUserModelId: string }

function sameFile(a: string | undefined, b: string): boolean {
  return a !== undefined && a.toLowerCase() === b.toLowerCase()
}

/** A shortcut is rewritten only when it is missing or no longer points at this install with the Aero AUMID. */
export function shortcutNeedsWrite(
  existing: ShortcutDetails | null,
  want: AeroShortcutWant
): 'create' | 'replace' | null {
  if (existing === null) {
    return 'create'
  }
  const current =
    sameFile(existing.target, want.target) &&
    sameFile(existing.cwd, want.cwd) &&
    existing.appUserModelId === want.appUserModelId
  return current ? null : 'replace'
}

function readExistingShortcut(path: string): ShortcutDetails | null {
  try {
    return shell.readShortcutLink(path)
  } catch {
    return null
  }
}

/**
 * Windows files toasts under the AUMID of the Start menu shortcut, and only the app itself can write a shortcut
 * that carries one. An explicit --user-data-dir (a dev or proof run) never touches the user's Start menu
 * unless AERO_START_MENU_DIR names another folder. Only a real install (the default folder or one marked by
 * `pnpm aero:install`) may own the shortcut: a dist/win-unpacked or staged-<sha> copy would repoint it.
 */
export async function ensureAeroStartMenuShortcut(): Promise<'create' | 'replace' | null> {
  if (process.platform !== 'win32' || !app.isPackaged) {
    return null
  }
  const paths = resolveAeroUpdatePaths(process.env, process.execPath, process.resourcesPath ?? '')
  if (!(await checkAeroInstallFolder(paths))) {
    return null
  }
  const folder =
    process.env.AERO_START_MENU_DIR ||
    (app.commandLine.hasSwitch('user-data-dir')
      ? ''
      : join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'))
  if (!folder) {
    return null
  }
  const path = join(folder, AERO_START_MENU_SHORTCUT_NAME)
  const want: AeroShortcutWant = {
    target: process.execPath,
    cwd: dirname(process.execPath),
    appUserModelId: AERO_APP_ID
  }
  const operation = shortcutNeedsWrite(readExistingShortcut(path), want)
  if (operation === null) {
    return null
  }
  await mkdir(folder, { recursive: true })
  const written = shell.writeShortcutLink(path, operation, {
    target: want.target,
    cwd: want.cwd,
    appUserModelId: want.appUserModelId,
    description: 'Aero Orca'
  })
  return written ? operation : null
}
