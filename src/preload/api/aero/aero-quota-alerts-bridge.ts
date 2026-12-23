import { ipcRenderer } from 'electron'
import type { AeroQuotaAlertsApi } from '../../../shared/aero/aero-quota-alerts'

export const aeroQuotaAlertsApi = {
  notify: (notice) => ipcRenderer.invoke('aeroQuotaAlerts:notify', notice),
  setThresholds: (settings) => ipcRenderer.invoke('aeroQuotaAlerts:setThresholds', settings)
} satisfies AeroQuotaAlertsApi
