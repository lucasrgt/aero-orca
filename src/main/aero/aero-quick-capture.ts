import { app, globalShortcut } from 'electron'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  AERO_QUICK_CAPTURE_ACCELERATOR,
  type AeroQuickCaptureState
} from '../../shared/aero/aero-quick-capture'
import { mainWindow } from '../window/app-window-registry'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { isCurrentLinuxWaylandSession } from '../startup/linux-display/current-linux-wayland-session'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'
import { quitTeardownStartGate } from '../startup/quit/quit-teardown-start-gate'
import { writePluginFileAtomically } from '../plugins/installation/plugin-atomic-file-write'

let enabled: boolean | null = null
let registered = false
let quitHooked = false
// Set by the shortcut until the main window's dialog takes it, so a window still loading opens it too.
let pending = false
let writes: Promise<unknown> = Promise.resolve()

function settingsPath(): string {
  return join(app.getPath('userData'), 'aero-quick-capture.json')
}

function readEnabled(): boolean {
  if (enabled !== null) {
    return enabled
  }
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as { enabled?: unknown }
    enabled = parsed.enabled !== false
  } catch {
    enabled = true
  }
  return enabled
}

function open(): void {
  if (isNativeUpdateInstallUnderWay() || quitTeardownStartGate.hasStarted()) {
    return
  }
  pending = true
  // The app's own activation path: takes the foreground, reinforces it on Windows, reopens a closed window.
  void import('../startup/main-window/main-window-actions').then(({ focusExistingWindow }) => {
    focusExistingWindow()
    const window = mainWindow()
    if (window && !window.isDestroyed() && !window.webContents.isLoading()) {
      window.webContents.send('aeroQuickCapture:open')
    }
  })
}

export function takeAeroQuickCapturePending(): boolean {
  const was = pending
  pending = false
  return was
}

function state(): AeroQuickCaptureState {
  const unsupported = isCurrentLinuxWaylandSession()
  return { enabled: readEnabled(), registered, ...(unsupported ? { unsupported } : {}) }
}

/** Registers or drops the shortcut to match the setting; a test instance never takes a system-wide key. */
export function syncAeroQuickCapture(): AeroQuickCaptureState {
  const want = readEnabled() && !isBackgroundLaunch() && !isCurrentLinuxWaylandSession()
  if (want && !registered) {
    try {
      registered = globalShortcut.register(AERO_QUICK_CAPTURE_ACCELERATOR, open)
    } catch {
      registered = false
    }
  } else if (!want && registered) {
    globalShortcut.unregister(AERO_QUICK_CAPTURE_ACCELERATOR)
    registered = false
  }
  if (!quitHooked) {
    quitHooked = true
    app.on('will-quit', () => {
      if (registered) {
        globalShortcut.unregister(AERO_QUICK_CAPTURE_ACCELERATOR)
        registered = false
      }
    })
  }
  return state()
}

export function readAeroQuickCaptureState(): AeroQuickCaptureState {
  return state()
}

/** Saves one after another and atomically; the switch only takes effect once it is on disk. */
export function setAeroQuickCaptureEnabled(next: boolean): Promise<AeroQuickCaptureState> {
  const path = settingsPath()
  const write = writes.then(async () => {
    await mkdir(dirname(path), { recursive: true })
    await writePluginFileAtomically(path, `${JSON.stringify({ enabled: next })}\n`)
    enabled = next
    return syncAeroQuickCapture()
  })
  writes = write.catch(() => undefined)
  return write
}
