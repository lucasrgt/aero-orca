import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'

const settingsSchema = lazyZodSchema(() => z.object({ systemNotices: z.boolean() }))

let enabled: boolean | null = null

const settingsPath = (): string => join(aeroUserDataPath(), 'aero-inbox-settings.json')

/** Off unless turned on: the inbox itself never interrupts anyone. */
export async function readAeroInboxSystemNotices(): Promise<boolean> {
  if (enabled !== null) {
    return enabled
  }
  const saved = await readFile(settingsPath(), 'utf8')
    .then((raw) => settingsSchema.parse(JSON.parse(raw)).systemNotices)
    .catch(() => false)
  // A choice made during the read wins.
  enabled ??= saved
  return enabled
}

export async function setAeroInboxSystemNotices(next: boolean): Promise<boolean> {
  await writePluginFileAtomically(settingsPath(), `${JSON.stringify({ systemNotices: next })}\n`)
  enabled = next
  return next
}
