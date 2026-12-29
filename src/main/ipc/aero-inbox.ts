import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { showAeroDesktopNotice } from '../aero/aero-desktop-notice'
import {
  readAeroInboxSystemNotices,
  setAeroInboxSystemNotices
} from '../aero/inbox/aero-inbox-notice-setting'
import { createAeroInboxNotices } from '../aero/inbox/aero-inbox-notices'
import { ackAeroInbox, listAeroInbox } from '../aero/inbox/aero-inbox-store'
import { ensureAeroInboxWatch, stopAeroInboxWatch } from '../aero/inbox/aero-inbox-watch'
import { setAeroTranslator } from '../host/aero-translate-port'
import { translateMain } from '../i18n/main-i18n'
import type { Store } from '../persistence/loading-store/store'
import { mainWindow } from '../window/app-window-registry'
import { sendToAllFullWindows } from '../window/app-window-routing'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'
import { aeroPhoneNotices } from './aero-phone'
import { isFullTrustUIRenderer } from './ui'

const path = lazyZodSchema(() => z.string().max(4096).refine(isAbsolute))
const ListInput = lazyZodSchema(() => z.strictObject({ path }))
const AckInput = lazyZodSchema(() =>
  z.strictObject({ path, ids: z.union([z.literal('all'), z.array(z.string().max(64)).max(200)]) })
)

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero inbox sender')
  }
}

/** The notes agents and routines leave: read and marked here, written by `orca aero mcp` and the app. */
export function registerAeroInboxHandlers(store: Store): void {
  setAeroTranslator(translateMain)
  const notices = createAeroInboxNotices((notice) => {
    // Someone looking at the app already sees the badge.
    if (BrowserWindow.getFocusedWindow() === null) {
      showAeroDesktopNotice(store, notice, mainWindow())
    }
  })
  const watchInbox = () =>
    ensureAeroInboxWatch((files) => {
      sendToAllFullWindows('aeroInbox:changed')
      void notices.noteChanged(files)
      void aeroPhoneNotices.noteChanged(files)
    })
  void watchInbox()
  app.once('will-quit', stopAeroInboxWatch)
  for (const channel of ['list', 'ack', 'systemNotices', 'setSystemNotices']) {
    ipcMain.removeHandler(`aeroInbox:${channel}`)
  }
  ipcMain.handle('aeroInbox:list', async (event, given: unknown) => {
    trusted(event)
    await watchInbox()
    return listAeroInbox(await resolveAuthorizedPath(ListInput.parse(given).path, store))
  })
  ipcMain.handle('aeroInbox:ack', async (event, given: unknown) => {
    trusted(event)
    const input = AckInput.parse(given)
    return ackAeroInbox(await resolveAuthorizedPath(input.path, store), input.ids)
  })
  ipcMain.handle('aeroInbox:systemNotices', (event) => {
    trusted(event)
    return readAeroInboxSystemNotices()
  })
  ipcMain.handle('aeroInbox:setSystemNotices', (event, enabled: unknown) => {
    trusted(event)
    return setAeroInboxSystemNotices(enabled === true)
  })
}
