import { ipcRenderer } from 'electron'
import type { AeroCrashApi } from '../../../shared/aero/aero-crash-issue'

export const aeroCrashApi = {
  latest: () => ipcRenderer.invoke('aeroCrash:latest'),
  preview: (args) => ipcRenderer.invoke('aeroCrash:preview', args),
  openIssue: (previewId) => ipcRenderer.invoke('aeroCrash:openIssue', previewId)
} satisfies AeroCrashApi
