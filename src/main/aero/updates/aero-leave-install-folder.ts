import { app } from 'electron'
import { dirname } from 'node:path'

/**
 * A Windows shortcut starts the app inside its install folder, and children inherit that. Crashpad's handler
 * outlives the app while agents run, so it would keep the folder from being swapped for an update.
 */
export function leaveAeroInstallFolder(): void {
  const installDir = dirname(process.execPath)
  if (
    process.platform !== 'win32' ||
    !app.isPackaged ||
    process.cwd().toLowerCase() !== installDir.toLowerCase()
  ) {
    return
  }
  try {
    // Where the update helper reopens the app from as well.
    process.chdir(dirname(installDir))
  } catch (error) {
    console.error('[aero-update] Could not leave the install folder:', error)
  }
}
