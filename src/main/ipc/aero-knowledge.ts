import { ipcMain, type WebContents } from 'electron'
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
import {
  curateAeroChatTurn,
  decideAeroCuratorProposal,
  onAeroCuratorChange,
  readAeroCuratorState,
  runAeroCuratorNow,
  switchAeroCurator
} from '../aero/knowledge/aero-curator'
import { configureAeroCuratorChats } from '../aero/knowledge/aero-curator-chats'
import type { AeroAuthorizePath } from '../aero/knowledge/aero-knowledge-sessions'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'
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
  retire: retireAeroKnowledge,
  // Reading proposals shows what chats said, so it needs full trust too.
  curator: readAeroCuratorState,
  setCurator: switchAeroCurator,
  runCurator: runAeroCuratorNow,
  decideProposal: decideAeroCuratorProposal
}

/** The Knowledge page: reads need an authorized path, writes a full-trust app window as well. */
export function registerAeroKnowledgeHandlers(store: Store): void {
  const authorize = (path: string) => resolveAuthorizedPath(path, store)
  const watching = new Set<WebContents>()
  configureAeroCuratorChats((path, sessionId) => curateAeroChatTurn(path, sessionId, authorize))
  onAeroCuratorChange(() => {
    for (const contents of watching) {
      if (contents.isDestroyed()) {
        watching.delete(contents)
      } else {
        contents.send('aeroKnowledge:curatorChanged')
      }
    }
  })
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
      if (name === 'curator') {
        watching.add(event.sender)
      }
      return handler(given, authorize)
    })
  }
}
