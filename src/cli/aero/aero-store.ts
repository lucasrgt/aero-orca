import { resolve } from 'node:path'
import {
  clearAeroDataStore,
  listAeroDataStores,
  setAeroDataStore
} from '../../main/aero/data-store/aero-data-store-mapping'
import { aeroDataStoresPath } from '../../main/aero/data-store/aero-data-store-file'
import type { CommandHandler } from '../dispatch/dispatch'
import { assertAeroLocalExecution, readAeroPathFlag } from './aero-local-only'

function storeFlag(flags: ReadonlyMap<string, string | boolean>): string {
  const store = flags.get('store')
  if (typeof store !== 'string' || !store.trim()) {
    throw new Error('--store must name the external store folder')
  }
  return store
}

function print(json: boolean, value: Record<string, unknown>, text: string): void {
  console.log(json ? JSON.stringify(value, null, 2) : text)
}

/**
 * Manages the per-profile mapping of a project folder to the external store AeroFortress keeps its
 * data in (a confidential workspace). Only the mapping is written; the store is never touched.
 */
export const AERO_STORE_HANDLERS: Record<string, CommandHandler> = {
  'aero store set': async ({ flags, cwd, json }) => {
    assertAeroLocalExecution(flags, 'orca aero store set', 'it writes the local profile')
    const project = resolve(cwd, readAeroPathFlag(flags) ?? '.')
    await setAeroDataStore(project, resolve(cwd, storeFlag(flags)))
    print(json, { project, mapped: true }, `Mapped ${project} to its external store.`)
  },
  'aero store clear': async ({ flags, cwd, json }) => {
    assertAeroLocalExecution(flags, 'orca aero store clear', 'it writes the local profile')
    const project = resolve(cwd, readAeroPathFlag(flags) ?? '.')
    const removed = await clearAeroDataStore(project)
    print(
      json,
      { project, removed },
      removed ? `Cleared the store mapping of ${project}.` : `${project} had no store mapping.`
    )
  },
  'aero store list': async ({ flags, json }) => {
    assertAeroLocalExecution(flags, 'orca aero store list', 'it reads the local profile')
    const showPaths = flags.has('show-paths')
    const stores = (await listAeroDataStores()).map(({ project, store, status }) => ({
      project,
      status,
      ...(showPaths ? { store } : {})
    }))
    print(
      json,
      { file: aeroDataStoresPath(), stores },
      stores.length === 0
        ? 'No external stores are mapped.'
        : stores
            .map(
              (entry) => `${entry.project}  ${entry.status}${showPaths ? `  ${entry.store}` : ''}`
            )
            .join('\n')
    )
  }
}
