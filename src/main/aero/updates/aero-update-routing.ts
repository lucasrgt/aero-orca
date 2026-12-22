import type { UpdaterSetupOptions } from '../../updater/lifecycle/updater-setup'
import { sendToMainWindow } from '../../window/app-window-routing'
import { join } from 'node:path'
import { launcherOutsideInstall } from './aero-cli-mirror'
import { ensureAeroStartMenuShortcut } from './aero-start-menu-shortcut'
import { aeroUpdater } from './aero-updater'

// After the window's own startup reads; an agent started sooner waits for the same work.
const CLI_MIRROR_DELAY_MS = 5_000

export function startAeroUpdates(options?: UpdaterSetupOptions): void {
  // Best effort: a missing shortcut costs toast attribution, never the app.
  void ensureAeroStartMenuShortcut().catch(() => undefined)
  setTimeout(
    () => void launcherOutsideInstall(join(process.resourcesPath ?? '', 'bin', 'orca.exe')),
    CLI_MIRROR_DELAY_MS
  ).unref()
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
    sendToMainWindow('ui:openSettings')
  })
}

export function aeroApplyUpdate(): void {
  void aeroUpdater.apply()
}

export function aeroIsApplyingUpdate(): boolean {
  return aeroUpdater.isApplying()
}
