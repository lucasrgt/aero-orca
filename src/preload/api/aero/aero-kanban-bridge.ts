import { ipcRenderer } from 'electron'
import type { AeroKanbanPanelApi } from '../../../shared/aero/aero-kanban-panel'

export const aeroKanbanApi = {
  getEvaluationIntent: (args) => ipcRenderer.invoke('aeroKanban:getEvaluationIntent', args),
  approveAndRun: (args) => ipcRenderer.invoke('aeroKanban:approveAndRun', args),
  stopRun: (args) => ipcRenderer.invoke('aeroKanban:stopRun', args),
  recoverRun: (args) => ipcRenderer.invoke('aeroKanban:recoverRun', args),
  triage: (args) => ipcRenderer.invoke('aeroKanban:triage', args),
  retriageAnswered: (args) => ipcRenderer.invoke('aeroKanban:retriageAnswered', args),
  saveSpec: (args) => ipcRenderer.invoke('aeroKanban:saveSpec', args),
  setEffort: (args) => ipcRenderer.invoke('aeroKanban:setEffort', args),
  issueDraft: (args) => ipcRenderer.invoke('aeroKanban:issueDraft', args),
  createIssue: (args) => ipcRenderer.invoke('aeroKanban:createIssue', args),
  attachment: (args) => ipcRenderer.invoke('aeroKanban:attachment', args),
  attachmentPreview: (args) => ipcRenderer.invoke('aeroKanban:attachmentPreview', args),
  mutate: (args) => ipcRenderer.invoke('aeroKanban:mutate', args),
  list: (args) => ipcRenderer.invoke('aeroKanban:list', args)
} satisfies AeroKanbanPanelApi
