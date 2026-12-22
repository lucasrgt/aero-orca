import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  parseAeroStateFile,
  type AeroStateSections
} from '../../../shared/aero/state-transfer/aero-state-file'
import { aeroPathKey } from '../data-store/aero-data-store-file'
import { renderAeroState, type AeroStateHost } from './aero-state-snapshot'

export const AERO_STATE_BACKUP_DIR = 'aero-backups'

/**
 * The state about to be replaced, in the export format, with what the import adds, so importing it
 * puts the state back. Authority the import lowers stays lowered: only the user raises it. Null when
 * it cannot be kept.
 */
export async function writeAeroStateBackup(
  host: AeroStateHost,
  { current, next }: { current: AeroStateSections; next: AeroStateSections }
): Promise<string | null> {
  const added = Object.fromEntries(Object.keys(next.autonomy.reportOnly).map((key) => [key, false]))
  const mapped = new Set(current.dataStores.map(({ project }) => aeroPathKey(project)))
  const text = renderAeroState(
    {
      ...current,
      autonomy: {
        ...current.autonomy,
        reportOnly: { ...added, ...current.autonomy.reportOnly }
      }
    },
    {
      dataStores: next.dataStores.filter(({ project }) => !mapped.has(aeroPathKey(project))),
      scheduled: next.scheduled.map(({ id }) => id)
    }
  )
  const directory = join(host.dataDirectory, AERO_STATE_BACKUP_DIR)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
  const path = join(directory, `aero-state-${stamp}-${randomUUID().slice(0, 8)}.json`)
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const handle = await open(path, 'wx', 0o600)
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    return parseAeroStateFile(await readFile(path, 'utf8')).ok ? path : null
  } catch {
    return null
  }
}
