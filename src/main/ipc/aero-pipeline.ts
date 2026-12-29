import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { readAeroPipeline } from '../aero/aero-pipeline-read'
import { ensureAeroStoreWatch } from '../aero/data-store/aero-data-store-watch'
import type { Store } from '../persistence/loading-store/store'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'
import { isFullTrustUIRenderer } from './ui'

const ReadInput = lazyZodSchema(() =>
  z.strictObject({ path: z.string().max(4096).refine(isAbsolute) })
)

/** Read only: the chat's checkout is authorized like every other project path. */
export function registerAeroPipelineHandlers(store: Store): void {
  ipcMain.removeHandler('aeroPipeline:read')
  ipcMain.handle('aeroPipeline:read', async (event: IpcMainInvokeEvent, given: unknown) => {
    if (!isFullTrustUIRenderer(event.sender)) {
      throw new Error('Unauthorized Aero pipeline sender')
    }
    const root = await resolveAuthorizedPath(ReadInput.parse(given).path, store)
    void ensureAeroStoreWatch(root)
    return readAeroPipeline(root)
  })
}
