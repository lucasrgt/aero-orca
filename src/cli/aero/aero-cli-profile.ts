import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  getPlatformProfileDirName,
  declareAeroProfileDirName
} from '../../shared/aero/profile/aero-profile-dir-name'

/** Only fork builds ship resources/aero-update (the overlay's extra resource), so its presence next to the executable marks an Aero install. */
export function isAeroInstallLayout(
  execPath: string,
  pathExists: (path: string) => boolean = existsSync
): boolean {
  return pathExists(join(dirname(execPath), 'resources', 'aero-update'))
}

/**
 * The bundled CLI runs the app executable as Node, so a CLI started from an Aero install must resolve the
 * fork's profile (and runtime metadata) rather than upstream Orca's `orca` default. The CLI entry calls this first
 * thing, and the declaration it makes is process-wide, so the main-process modules the CLI loads agree.
 */
export function cliPlatformProfileDirName(
  execPath: string = process.execPath,
  pathExists?: (path: string) => boolean
): string {
  if (isAeroInstallLayout(execPath, pathExists)) {
    declareAeroProfileDirName()
  }
  return getPlatformProfileDirName()
}
