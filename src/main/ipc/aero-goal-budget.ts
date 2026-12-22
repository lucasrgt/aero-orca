import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  dismissAeroGoalBudget,
  listAeroGoalBudgets,
  loadAeroGoalBudgets,
  onAeroGoalBudgetsChanged,
  setAeroGoalBudget
} from '../aero/goals/aero-goal-budget-service'
import { sendToAllFullWindows } from '../window/app-window-routing'
import { isFullTrustUIRenderer } from './ui'

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero goal budget sender')
  }
}

export function registerAeroGoalBudgetHandlers(): void {
  void loadAeroGoalBudgets().catch((error: unknown) =>
    console.warn('[aero] Goal budgets could not be read', error)
  )
  onAeroGoalBudgetsChanged((list) => sendToAllFullWindows('aeroGoalBudget:changed', list))
  for (const channel of ['list', 'set', 'dismiss']) {
    ipcMain.removeHandler(`aeroGoalBudget:${channel}`)
  }
  ipcMain.handle('aeroGoalBudget:list', (event) => {
    trusted(event)
    return listAeroGoalBudgets()
  })
  ipcMain.handle('aeroGoalBudget:set', (event, sessionId: unknown, tokens: unknown) => {
    trusted(event)
    return typeof sessionId === 'string' && (tokens === null || typeof tokens === 'number')
      ? setAeroGoalBudget(sessionId, tokens)
      : { ok: false, reason: 'invalid' }
  })
  ipcMain.handle('aeroGoalBudget:dismiss', async (event, sessionId: unknown) => {
    trusted(event)
    if (typeof sessionId === 'string') {
      await dismissAeroGoalBudget(sessionId)
    }
  })
}
