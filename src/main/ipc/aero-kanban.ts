import { ipcMain } from 'electron'
import type { Store } from '../persistence/loading-store/store'
import { readAeroKanbanPanel } from '../aero/aero-kanban-panel'
import { mutateAeroKanbanPanel, saveAeroKanbanSpecPanel } from '../aero/aero-kanban-mutation'
import { triageAeroKanbanPanel } from '../aero/aero-kanban-triage'
import { mutateAeroKanbanAttachment } from '../aero/aero-kanban-attachment'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'

export function registerAeroKanbanHandlers(store: Store): void {
  ipcMain.handle('aeroKanban:triage', (_event, args: unknown) =>
    triageAeroKanbanPanel(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:saveSpec', (_event, args: unknown) =>
    saveAeroKanbanSpecPanel(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:attachment', (_event, args: unknown) =>
    mutateAeroKanbanAttachment(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:mutate', (_event, args: unknown) =>
    mutateAeroKanbanPanel(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:list', (_event, args: unknown) =>
    readAeroKanbanPanel(
      args !== null && typeof args === 'object' && 'path' in args ? args.path : undefined,
      (path) => resolveAuthorizedPath(path, store)
    )
  )
}
