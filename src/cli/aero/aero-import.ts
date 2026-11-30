import { resolve } from 'node:path'
import { stageAeroImport } from '../../main/aero/aero-import-stage'
import type { CommandHandler } from '../dispatch/dispatch'
import { assertAeroLocalExecution } from './aero-local-only'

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
  }
}
