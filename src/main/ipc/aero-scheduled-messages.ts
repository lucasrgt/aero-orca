import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  aeroScheduledMessagesStore,
  type AeroScheduledMessagesStore
} from '../aero/aero-scheduled-messages-store'
import { sendToAllFullWindows } from '../window/app-window-routing'
import {
  AERO_LATER_MAX_MS,
  parseAeroScheduledMessages,
  type AeroScheduledFinish
} from '../../shared/aero/aero-later-command'
import { isFullTrustUIRenderer } from './ui'

const CHANNELS = ['list', 'add', 'remove', 'sendNow', 'claim', 'finish'] as const

function trusted(event: IpcMainInvokeEvent): number {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero scheduled message sender')
  }
  return event.sender.id
}

function finishOutcome(value: unknown): AeroScheduledFinish {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  if (record.kind === 'retry' && typeof record.at === 'number' && Number.isFinite(record.at)) {
    return { kind: 'retry', at: record.at }
  }
  return record.kind === 'sent' ? { kind: 'sent' } : { kind: 'failed' }
}

export function sharedAeroScheduledMessagesStore(): AeroScheduledMessagesStore {
  return aeroScheduledMessagesStore((list) =>
    sendToAllFullWindows('aeroScheduledMessages:changed', list)
  )
}

/** `/later` messages are sent from whichever app window holds the chat, so main keeps the list. */
export function registerAeroScheduledMessagesHandlers(): void {
  const store = sharedAeroScheduledMessagesStore()
  for (const channel of CHANNELS) {
    ipcMain.removeHandler(`aeroScheduledMessages:${channel}`)
  }
  ipcMain.handle('aeroScheduledMessages:list', (event) => {
    trusted(event)
    return store.read()
  })
  ipcMain.handle('aeroScheduledMessages:add', (event, message: unknown) => {
    trusted(event)
    const [valid] = parseAeroScheduledMessages(JSON.stringify([message]))
    if (!valid || !valid.text.trim() || valid.runAt - Date.now() > AERO_LATER_MAX_MS) {
      return false
    }
    // Retry state is main's own; a window only names the message and its time.
    const { retryAt: _retry, firstTriedAt: _tried, ...fresh } = valid
    return store.add(fresh)
  })
  ipcMain.handle('aeroScheduledMessages:remove', (event, id: unknown) => {
    trusted(event)
    if (typeof id === 'string') {
      store.remove(id)
    }
  })
  ipcMain.handle('aeroScheduledMessages:sendNow', (event, id: unknown) => {
    trusted(event)
    if (typeof id === 'string') {
      store.sendNow(id)
    }
  })
  ipcMain.handle('aeroScheduledMessages:claim', (event, id: unknown) => {
    const by = trusted(event)
    return typeof id === 'string' ? store.claim(id, by) : null
  })
  ipcMain.handle('aeroScheduledMessages:finish', (event, id: unknown, outcome: unknown) => {
    const by = trusted(event)
    if (typeof id === 'string') {
      store.finish(id, by, finishOutcome(outcome))
    }
  })
}
