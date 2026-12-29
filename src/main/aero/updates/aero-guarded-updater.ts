import { UpdaterSetup } from '../../updater/lifecycle/updater-setup'
import type { ElectronAutoUpdater } from '../../updater/electron-updater-loader'
import { UpdateFeed } from '../../updater/releases/update-feed'
import { guardAeroAutoUpdater } from './aero-feed-guard'

/** Every part of the stock updater reaches electron-updater through its feed. */
class AeroGuardedFeed extends UpdateFeed {
  override autoUpdater(): ElectronAutoUpdater {
    return guardAeroAutoUpdater(super.autoUpdater())
  }
}

/** The stock updater class with electron-updater switched off; every fork entry point is answered by the Aero updater. */
export class AeroGuardedUpdater extends UpdaterSetup {
  protected override createFeed(): UpdateFeed {
    return new AeroGuardedFeed()
  }
}
