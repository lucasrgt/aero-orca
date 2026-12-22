import { ipcRenderer } from 'electron'
import type { AeroGoalBudget, AeroGoalBudgetApi } from '../../../shared/aero/aero-goal-budget'
import { subscribeToIpc } from '../subscribe-to-ipc'

export const aeroGoalBudgetApi = {
  list: () => ipcRenderer.invoke('aeroGoalBudget:list'),
  set: (sessionId, tokens) => ipcRenderer.invoke('aeroGoalBudget:set', sessionId, tokens),
  dismiss: (sessionId) => ipcRenderer.invoke('aeroGoalBudget:dismiss', sessionId),
  onChanged: (callback) =>
    subscribeToIpc(
      'aeroGoalBudget:changed',
      (_event: Electron.IpcRendererEvent, list: AeroGoalBudget[]) => callback(list)
    )
} satisfies AeroGoalBudgetApi
