import { UpdaterSetup } from '../../updater/lifecycle/updater-setup'
import type { ElectronAutoUpdater } from '../../updater/electron-updater-loader'
import { guardAeroAutoUpdater } from './aero-feed-guard'

/** The stock updater class with electron-updater switched off; every fork entry point is answered by the Aero updater. */
export class AeroGuardedUpdater extends UpdaterSetup {
  protected override getAutoUpdater(): ElectronAutoUpdater {
    return guardAeroAutoUpdater(super.getAutoUpdater())
  }
}
