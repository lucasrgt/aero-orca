import { ipcRenderer } from 'electron'
import type { AeroKanbanPanelApi } from '../../../shared/aero/aero-kanban-panel'

export const aeroKanbanApi = {
  getEvaluationIntent: (args) => ipcRenderer.invoke('aeroKanban:getEvaluationIntent', args),
  evaluateRun: (args) => ipcRenderer.invoke('aeroKanban:evaluateRun', args),
  approveAndRun: (args) => ipcRenderer.invoke('aeroKanban:approveAndRun', args),
  stopRun: (args) => ipcRenderer.invoke('aeroKanban:stopRun', args),
  recoverRun: (args) => ipcRenderer.invoke('aeroKanban:recoverRun', args),
  triage: (args) => ipcRenderer.invoke('aeroKanban:triage', args),
  saveSpec: (args) => ipcRenderer.invoke('aeroKanban:saveSpec', args),
  attachment: (args) => ipcRenderer.invoke('aeroKanban:attachment', args),
  mutate: (args) => ipcRenderer.invoke('aeroKanban:mutate', args),
  list: (args) => ipcRenderer.invoke('aeroKanban:list', args)
} satisfies AeroKanbanPanelApi
