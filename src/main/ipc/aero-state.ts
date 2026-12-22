import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import { readAeroAgentModes, writeAeroAgentModes } from '../aero/aero-agent-modes-store'
import { readAeroQuickCaptureState, setAeroQuickCaptureEnabled } from '../aero/aero-quick-capture'
import { readAeroLoopRotation, setAeroLoopRotation } from '../aero/loops/aero-loop-rotation'
import {
  applyAeroStateImport,
  previewAeroStateImport
} from '../aero/state-transfer/aero-state-import'
import {
  renderAeroState,
  snapshotAeroState,
  type AeroStateHost
} from '../aero/state-transfer/aero-state-snapshot'
import { writePluginFileAtomically } from '../plugins/installation/plugin-atomic-file-write'
import {
  AERO_STATE_MAX_BYTES,
  AeroWindowSettings,
  parseAeroStateFile,
  type AeroStateFileFailure,
  type AeroStateImportPlan
} from '../../shared/aero/state-transfer/aero-state-file'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { sharedAeroScheduledMessagesStore } from './aero-scheduled-messages'
import { isFullTrustUIRenderer } from './ui'

const PlanId = lazyZodSchema(() => z.uuid())
const FILTERS = [{ name: 'JSON', extensions: ['json'] }]

function trusted(event: IpcMainInvokeEvent): BrowserWindow | null {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero state sender')
  }
  return BrowserWindow.fromWebContents(event.sender)
}

function stateHost(): AeroStateHost {
  const scheduled = sharedAeroScheduledMessagesStore()
  return {
    dataDirectory: app.getPath('userData'),
    readQuickCapture: () => readAeroQuickCaptureState().enabled,
    setQuickCapture: setAeroQuickCaptureEnabled,
    readLoopRotation: readAeroLoopRotation,
    setLoopRotation: setAeroLoopRotation,
    readAgentModes: readAeroAgentModes,
    writeAgentModes: writeAeroAgentModes,
    readScheduled: () => scheduled.read(),
    addScheduled: (message) => scheduled.add(message),
    removeScheduled: (id) => scheduled.remove(id)
  }
}

async function readChosen(
  path: string
): Promise<{ text: string } | { failure: AeroStateFileFailure }> {
  try {
    const found = await stat(path)
    if (!found.isFile()) {
      return { failure: 'unreadable' }
    }
    return found.size > AERO_STATE_MAX_BYTES
      ? { failure: 'too-big' }
      : { text: await readFile(path, 'utf8') }
  } catch {
    return { failure: 'unreadable' }
  }
}

/** The fork's own state as one file, each way only by the user's click and through a file dialog. */
export function registerAeroStateHandlers(): void {
  for (const channel of ['export', 'chooseImport', 'applyImport']) {
    ipcMain.removeHandler(`aeroState:${channel}`)
  }
  ipcMain.handle('aeroState:export', async (event, given: unknown) => {
    const parent = trusted(event)
    const { sections, leftOut } = await snapshotAeroState(
      stateHost(),
      AeroWindowSettings.parse(given)
    )
    const text = renderAeroState(sections)
    if (!parseAeroStateFile(text).ok) {
      throw new Error('The Aero state could not be written in a form an import accepts')
    }
    const options: SaveDialogOptions = {
      defaultPath: `aero-orca-state-${new Date().toISOString().slice(0, 10)}.json`,
      filters: FILTERS
    }
    const { canceled, filePath } = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (canceled || !filePath) {
      return null
    }
    await writePluginFileAtomically(filePath, text, { mode: 0o600 })
    return { path: filePath, leftOut }
  })
  ipcMain.handle(
    'aeroState:chooseImport',
    async (
      event,
      given: unknown
    ): Promise<AeroStateImportPlan | { failure: AeroStateFileFailure } | null> => {
      const parent = trusted(event)
      const window = AeroWindowSettings.parse(given)
      const options: OpenDialogOptions = { properties: ['openFile'], filters: FILTERS }
      const { canceled, filePaths } = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options)
      if (canceled || !filePaths[0]) {
        return null
      }
      const chosen = await readChosen(filePaths[0])
      if ('failure' in chosen) {
        return chosen
      }
      const parsed = parseAeroStateFile(chosen.text)
      return parsed.ok
        ? previewAeroStateImport(stateHost(), parsed.file, window)
        : { failure: parsed.failure }
    }
  )
  ipcMain.handle('aeroState:applyImport', (event, id: unknown, given: unknown) => {
    trusted(event)
    return applyAeroStateImport(stateHost(), PlanId.parse(id), AeroWindowSettings.parse(given))
  })
}
