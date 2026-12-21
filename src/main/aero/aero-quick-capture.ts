import { app, globalShortcut } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  AERO_QUICK_CAPTURE_ACCELERATOR,
  type AeroQuickCaptureState
} from '../../shared/aero/aero-quick-capture'
import { mainWindow } from '../window/app-window-registry'
import { safelyRevealWindow } from '../window/activation/focus-existing-window'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'

let enabled: boolean | null = null
let registered = false
let quitHooked = false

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
  const window = mainWindow()
  if (!window || window.isDestroyed()) {
    return
  }
  safelyRevealWindow(window)
  window.webContents.send('aeroQuickCapture:open')
}

/** Registers or drops the shortcut to match the setting; a test instance never takes a system-wide key. */
export function syncAeroQuickCapture(): AeroQuickCaptureState {
  const want = readEnabled() && !isBackgroundLaunch()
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
  return { enabled: readEnabled(), registered }
}

export function setAeroQuickCaptureEnabled(next: boolean): AeroQuickCaptureState {
  enabled = next
  const path = settingsPath()
  if (!existsSync(dirname(path))) {
    mkdirSync(dirname(path), { recursive: true })
  }
  writeFileSync(path, JSON.stringify({ enabled: next }))
  return syncAeroQuickCapture()
}
