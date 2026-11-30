import { ipcRenderer } from 'electron'
import type { AeroKanbanPanelApi } from '../../../shared/aero/aero-kanban-panel'

export const aeroKanbanApi = {
  triage: (args) => ipcRenderer.invoke('aeroKanban:triage', args),
  saveSpec: (args) => ipcRenderer.invoke('aeroKanban:saveSpec', args),
  mutate: (args) => ipcRenderer.invoke('aeroKanban:mutate', args),
  list: (args) => ipcRenderer.invoke('aeroKanban:list', args)
} satisfies AeroKanbanPanelApi
