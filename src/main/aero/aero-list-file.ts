import { copyFile, readFile } from 'node:fs/promises'
import { writePluginFileAtomically } from '../plugins/installation/plugin-atomic-file-write'

function parsedList(raw: string): unknown[] | null {
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** A saved list. Only a missing file is an empty one: an unreadable file rejects, and one with
 *  entries this app cannot read is copied aside before the readable ones replace it. */
export async function readAeroListFile<T>(
  path: string,
  read: (entry: unknown) => T | null
): Promise<T[]> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return []
    }
    throw error
  }
  const saved = parsedList(raw)
  const entries = (saved ?? []).flatMap((entry) => read(entry) ?? [])
  if (!saved || entries.length < saved.length) {
    const aside = `${path}.corrupt-${Date.now()}`
    await copyFile(path, aside)
    await writePluginFileAtomically(path, `${JSON.stringify(entries, null, 2)}\n`)
    console.warn(`[aero] ${path} held entries that could not be read; it was copied to ${aside}`)
  }
  return entries
}
