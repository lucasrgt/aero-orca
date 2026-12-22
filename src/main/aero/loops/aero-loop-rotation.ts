import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'

let enabled: boolean | null = null

const settingsPath = (): string =>
  join(getAppEnvironment().getPath('userData'), 'aero-loop-rotation.json')

/** Off unless turned on: the agents already compact a full chat themselves. */
export function readAeroLoopRotation(): boolean {
  if (enabled === null) {
    try {
      const saved = JSON.parse(readFileSync(settingsPath(), 'utf8')) as { enabled?: unknown }
      enabled = saved.enabled === true
    } catch {
      enabled = false
    }
  }
  return enabled
}

export async function setAeroLoopRotation(next: boolean): Promise<boolean> {
  await writePluginFileAtomically(settingsPath(), `${JSON.stringify({ enabled: next })}\n`)
  enabled = next
  return next
}
