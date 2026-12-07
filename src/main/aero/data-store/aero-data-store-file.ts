import { realpath as realpathCallback } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { getPlatformProfileDirName } from '../../../shared/aero/profile/aero-profile-dir-name'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'

export const AERO_DATA_STORES_FILE = 'aero-data-stores.json'
const MAX_FILE_BYTES = 256 * 1024

/** A refusal that never carries a store path: a confidential location must not reach logs or output. */
export class AeroDataStoreError extends Error {}

export type AeroDataStoreEntry = { project: string; store: string }

const fileSchema = z.object({
  schema: z.literal(1),
  stores: z.array(z.object({ project: z.string().min(1), store: z.string().min(1) }))
})

/** The OS's own spelling of a path (case and 8.3 names on Windows): lookup keys must equal the stored ones. */
export function aeroRealpath(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    realpathCallback.native(path, (error, value) => (error ? reject(error) : resolve(value)))
  })
}

export function aeroPathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

/**
 * The profile folder: inside the app its own `userData` (what injection hands to agents), in the CLI
 * `ORCA_USER_DATA_PATH`, else the platform default.
 */
export function aeroUserDataPath(): string {
  if (hasAppEnvironment()) {
    return getAppEnvironment().getPath('userData')
  }
  if (process.env.ORCA_USER_DATA_PATH) {
    return process.env.ORCA_USER_DATA_PATH
  }
  const name = getPlatformProfileDirName()
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', name)
  }
  if (process.platform === 'win32') {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), name)
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), name)
}

export function aeroDataStoresPath(userData: string = aeroUserDataPath()): string {
  return join(userData, AERO_DATA_STORES_FILE)
}

/** The mapping, read without blocking; a mapping that cannot be trusted refuses instead of falling back to a repo. */
export async function readAeroDataStoreEntries(userData?: string): Promise<AeroDataStoreEntry[]> {
  let text: string
  try {
    text = await readFile(aeroDataStoresPath(userData), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw new AeroDataStoreError('the external-store mapping could not be read')
  }
  // A mapping that cannot be trusted must not let a confidential project fall back to its repo.
  if (text.length > MAX_FILE_BYTES) {
    throw new AeroDataStoreError('the external-store mapping is larger than expected; refusing it')
  }
  try {
    return fileSchema.parse(JSON.parse(text)).stores
  } catch {
    throw new AeroDataStoreError(
      'the external-store mapping is invalid; fix or remove aero-data-stores.json in the profile'
    )
  }
}

export function renderAeroDataStores(entries: readonly AeroDataStoreEntry[]): string {
  return JSON.stringify({ schema: 1, stores: entries }, null, 2)
}
