import type { UpdaterSetupOptions } from '../../updater/lifecycle/updater-setup'
import { getTrustedUIRendererWindow } from '../../ipc/ui'
import { ensureAeroStartMenuShortcut } from './aero-start-menu-shortcut'
import { aeroUpdater } from './aero-updater'

export function startAeroUpdates(options?: UpdaterSetupOptions): void {
  // Best effort: a missing shortcut costs toast attribution, never the app.
  void ensureAeroStartMenuShortcut().catch(() => undefined)
  aeroUpdater.start({
    getAutomaticUpdates: options?.getAutomaticUpdates,
    onBeforeQuit: options?.onBeforeQuit
  })
}

export function aeroCheckForUpdates(): void {
  void aeroUpdater.check()
}

/** The menu has no result surface of its own, so the check ends by opening Settings, where the Aero section reports it. */
export function aeroCheckFromMenu(): void {
  void aeroUpdater.check().finally(() => {
    getTrustedUIRendererWindow()?.webContents.send('ui:openSettings')
  })
}

export function aeroApplyUpdate(): void {
  void aeroUpdater.apply()
}

export function aeroIsApplyingUpdate(): boolean {
  return aeroUpdater.isApplying()
}
