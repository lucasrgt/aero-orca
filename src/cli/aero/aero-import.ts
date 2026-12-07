import { dirname, join, resolve } from 'node:path'
import { stageAeroImport } from '../../main/aero/aero-import-stage'
import { applyAeroImport } from '../../main/aero/import-apply/aero-import-apply'
import { AERO_USER_DATA_DIR_NAME } from '../../shared/aero/updates/aero-update-identity'
import { getPlatformUserDataPath } from '../runtime/profile/metadata'
import { getOfflineRuntimeAdmission } from '../runtime/status/status'
import type { CommandHandler } from '../dispatch/dispatch'
import { assertAeroLocalExecution } from './aero-local-only'

async function isProfileRunning(profile: string): Promise<boolean> {
  try {
    const admission = await getOfflineRuntimeAdmission(profile)
    return admission.reachable || admission.legacyPidRunning
  } catch {
    // A runtime that refuses this CLI's credentials is a runtime that is running.
    return true
  }
}

function stringFlag(
  flags: ReadonlyMap<string, string | boolean>,
  name: string
): string | undefined {
  const value = flags.get(name)
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`--${name} needs a path`)
  }
  return value
}

export const AERO_IMPORT_HANDLERS: Record<string, CommandHandler> = {
  'aero import stage': async ({ flags, cwd }) => {
    assertAeroLocalExecution(flags, 'orca aero import stage', 'it stages local profile files')
    const source = flags.get('source')
    const directory = flags.get('directory')
    if (
      typeof source !== 'string' ||
      !source.trim() ||
      typeof directory !== 'string' ||
      !directory.trim()
    ) {
      throw new Error('--source and --directory must name existing directories')
    }
    console.log(
      JSON.stringify(await stageAeroImport(resolve(cwd, source), resolve(cwd, directory)), null, 2)
    )
  },
  'aero import apply': async ({ flags, cwd }) => {
    assertAeroLocalExecution(flags, 'orca aero import apply', 'it writes local profile files')
    const stage = stringFlag(flags, 'stage')
    if (!stage) {
      throw new Error('--stage must name an aero-rehearsal folder')
    }
    // Aero Orca's own data folder, whichever build runs this command; upstream's neighbours are off limits.
    const appData = dirname(getPlatformUserDataPath())
    const profile = stringFlag(flags, 'profile')
    const result = await applyAeroImport({
      stage: resolve(cwd, stage),
      profile: profile ? resolve(cwd, profile) : join(appData, AERO_USER_DATA_DIR_NAME),
      dryRun: flags.has('dry-run'),
      refusedProfiles: [join(appData, 'orca'), join(appData, 'orca-dev')],
      isProfileRunning
    })
    console.log(JSON.stringify(result, null, 2))
  }
}
