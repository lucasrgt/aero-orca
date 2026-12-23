import { ipcRenderer } from 'electron'
import type { AeroAutonomyPanelApi } from '../../../shared/aero/aero-autonomy-panel'

export const aeroAutonomyApi = {
  get: (args) => ipcRenderer.invoke('aeroAutonomy:get', args),
  knowledgeReturns: (args) => ipcRenderer.invoke('aeroAutonomy:knowledgeReturns', args),
  change: (args) => ipcRenderer.invoke('aeroAutonomy:change', args),
  decisions: (args) => ipcRenderer.invoke('aeroAutonomy:decisions', args),
  decide: (args) => ipcRenderer.invoke('aeroAutonomy:decide', args),
  dispatch: (args) => ipcRenderer.invoke('aeroAutonomy:dispatch', args),
  setDispatch: (args) => ipcRenderer.invoke('aeroAutonomy:setDispatch', args),
  opener: () => ipcRenderer.invoke('aeroAutonomy:opener'),
  setOpener: (args) => ipcRenderer.invoke('aeroAutonomy:setOpener', args),
  arming: () => ipcRenderer.invoke('aeroAutonomy:arming'),
  arm: (args) => ipcRenderer.invoke('aeroAutonomy:arm', args),
  acceptPolicy: (args) => ipcRenderer.invoke('aeroAutonomy:acceptPolicy', args),
  confirmCards: (args) => ipcRenderer.invoke('aeroAutonomy:confirmCards', args),
  projectOrder: () => ipcRenderer.invoke('aeroAutonomy:projectOrder'),
  setProjectOrder: (args) => ipcRenderer.invoke('aeroAutonomy:setProjectOrder', args),
  intake: (args) => ipcRenderer.invoke('aeroAutonomy:intake', args),
  setSuggestions: (args) => ipcRenderer.invoke('aeroAutonomy:setSuggestions', args),
  importIssues: (args) => ipcRenderer.invoke('aeroAutonomy:importIssues', args),
  report: (args) => ipcRenderer.invoke('aeroAutonomy:report', args),
  setReport: (args) => ipcRenderer.invoke('aeroAutonomy:setReport', args),
  reopenDecision: (args) => ipcRenderer.invoke('aeroAutonomy:reopenDecision', args)
} satisfies AeroAutonomyPanelApi
