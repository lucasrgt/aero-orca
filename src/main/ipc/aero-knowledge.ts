import { ipcMain } from 'electron'
import type { Store } from '../persistence/loading-store/store'
import {
  createAeroKnowledge,
  listAeroKnowledge,
  listAeroScars,
  readAeroKnowledge,
  removeAeroKnowledge,
  retireAeroKnowledge,
  reviewAeroKnowledgeStore,
  updateAeroKnowledge,
  validateAeroKnowledge
} from '../aero/knowledge/aero-knowledge-panel'
import type { AeroAuthorizePath } from '../aero/knowledge/aero-knowledge-sessions'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { isFullTrustUIRenderer } from './ui'

type Handler = (given: unknown, authorize: AeroAuthorizePath) => Promise<unknown>

const READS: Record<string, Handler> = {
  list: listAeroKnowledge,
  read: readAeroKnowledge,
  review: reviewAeroKnowledgeStore,
  scars: listAeroScars
}
const WRITES: Record<string, Handler> = {
  create: createAeroKnowledge,
  update: updateAeroKnowledge,
  remove: removeAeroKnowledge,
  validate: validateAeroKnowledge,
  retire: retireAeroKnowledge
}

/** The Knowledge page: reads need an authorized path, writes a full-trust app window as well. */
export function registerAeroKnowledgeHandlers(store: Store): void {
  const authorize = (path: string) => resolveAuthorizedPath(path, store)
  for (const [name, handler] of Object.entries(READS)) {
    ipcMain.removeHandler(`aeroKnowledge:${name}`)
    ipcMain.handle(`aeroKnowledge:${name}`, (_event, given: unknown) => handler(given, authorize))
  }
  for (const [name, handler] of Object.entries(WRITES)) {
    ipcMain.removeHandler(`aeroKnowledge:${name}`)
    ipcMain.handle(`aeroKnowledge:${name}`, (event, given: unknown) => {
      if (!isFullTrustUIRenderer(event.sender)) {
        throw new Error('Unauthorized Aero knowledge sender')
      }
      return handler(given, authorize)
    })
  }
}
