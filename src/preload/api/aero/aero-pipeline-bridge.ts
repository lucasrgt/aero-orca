import { ipcRenderer } from 'electron'
import type { AeroPipelineApi } from '../../../shared/aero/aero-pipeline-progress'

export const aeroPipelineApi = {
  read: (input) => ipcRenderer.invoke('aeroPipeline:read', input)
} satisfies AeroPipelineApi
