import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'

const settingsSchema = lazyZodSchema(() => z.object({ enabled: z.boolean() }))

let enabled: boolean | null = null

const settingsPath = (): string =>
  join(getAppEnvironment().getPath('userData'), 'aero-loop-rotation.json')

/** Off unless turned on: the agents already compact a full chat themselves. */
export async function readAeroLoopRotation(): Promise<boolean> {
  if (enabled !== null) {
    return enabled
  }
  const saved = await readFile(settingsPath(), 'utf8')
    .then((raw) => settingsSchema.parse(JSON.parse(raw)).enabled)
    .catch(() => false)
  // A choice made during the read wins.
  enabled ??= saved
  return enabled
}

export async function setAeroLoopRotation(next: boolean): Promise<boolean> {
  await writePluginFileAtomically(settingsPath(), `${JSON.stringify({ enabled: next })}\n`)
  enabled = next
  return next
}
