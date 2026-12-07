import { lstat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { aeroRealpath } from './data-store/aero-data-store-file'
import { hasAeroData } from './data-store/aero-data-location'

async function isDirectory(path: string): Promise<boolean> {
  return (await lstat(path).catch(() => null))?.isDirectory() ?? false
}

/**
 * Whether `cwd` sits in a repo that carries AeroFortress data: `.aerofortress`, `.nya` or a mapped external
 * store at or above it. A mapping that cannot be read counts as data: the injection still runs, and the
 * knowledge tools refuse on their own, so a broken mapping never hides the harness from an agent.
 */
export async function hasAeroAgentData(cwd: string): Promise<boolean> {
  const start = resolve(cwd)
  try {
    for (
      let directory = await aeroRealpath(start).catch(() => start);
      ;
      directory = dirname(directory)
    ) {
      if ((await hasAeroData(directory)) || (await isDirectory(join(directory, '.nya')))) {
        return true
      }
      if (dirname(directory) === directory) {
        return false
      }
    }
  } catch {
    return true
  }
}
