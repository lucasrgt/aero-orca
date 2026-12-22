import { ipcRenderer } from 'electron'
import type { AeroKnowledgePanelApi } from '../../../shared/aero/aero-knowledge-panel'

export const aeroKnowledgeApi = {
  list: (args) => ipcRenderer.invoke('aeroKnowledge:list', args),
  read: (args) => ipcRenderer.invoke('aeroKnowledge:read', args),
  review: (args) => ipcRenderer.invoke('aeroKnowledge:review', args),
  scars: (args) => ipcRenderer.invoke('aeroKnowledge:scars', args),
  create: (args) => ipcRenderer.invoke('aeroKnowledge:create', args),
  update: (args) => ipcRenderer.invoke('aeroKnowledge:update', args),
  remove: (args) => ipcRenderer.invoke('aeroKnowledge:remove', args),
  validate: (args) => ipcRenderer.invoke('aeroKnowledge:validate', args),
  retire: (args) => ipcRenderer.invoke('aeroKnowledge:retire', args),
  curator: (args) => ipcRenderer.invoke('aeroKnowledge:curator', args),
  setCurator: (args) => ipcRenderer.invoke('aeroKnowledge:setCurator', args),
  runCurator: (args) => ipcRenderer.invoke('aeroKnowledge:runCurator', args),
  decideProposal: (args) => ipcRenderer.invoke('aeroKnowledge:decideProposal', args),
  onCuratorChanged: (listener) => {
    const changed = () => listener()
    ipcRenderer.on('aeroKnowledge:curatorChanged', changed)
    return () => {
      ipcRenderer.removeListener('aeroKnowledge:curatorChanged', changed)
    }
  }
} satisfies AeroKnowledgePanelApi
