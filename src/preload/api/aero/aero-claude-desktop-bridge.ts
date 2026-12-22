import { ipcRenderer } from 'electron'
import type { AeroClaudeDesktopApi } from '../../../shared/aero/aero-claude-desktop'

export const aeroClaudeDesktopApi = {
  get: () => ipcRenderer.invoke('aeroClaudeDesktop:get'),
  link: (projectPath) => ipcRenderer.invoke('aeroClaudeDesktop:link', projectPath),
  unlink: () => ipcRenderer.invoke('aeroClaudeDesktop:unlink')
} satisfies AeroClaudeDesktopApi
