import { join, resolve } from 'node:path'
import type { App } from 'electron'
import { AERO_USER_DATA_DIR_NAME } from '../../../shared/aero/updates/aero-update-identity'
import { declareAeroProfileDirName } from '../../../shared/aero/profile/aero-profile-dir-name'

type AeroIdentityApp = Pick<App, 'getPath' | 'setPath'> & {
  commandLine: Pick<App['commandLine'], 'hasSwitch' | 'getSwitchValue'>
}

function sameFolder(a: string, b: string): boolean {
  return resolve(a).toLowerCase() === resolve(b).toLowerCase()
}

/**
 * A packaged fork build keeps its own profile so it can run beside an installed upstream Orca. An explicit
 * --user-data-dir (a proof or a second profile) wins, except the one folder that would put the fork on upstream's
 * own data: that is redirected to the fork's profile.
 */
export function applyAeroPackagedUserData(app: AeroIdentityApp): void {
  declareAeroProfileDirName()
  const appData = app.getPath('appData')
  const own = join(appData, AERO_USER_DATA_DIR_NAME)
  if (app.commandLine.hasSwitch('user-data-dir')) {
    const explicit = app.commandLine.getSwitchValue('user-data-dir')
    if (explicit && sameFolder(explicit, join(appData, 'orca'))) {
      app.setPath('userData', own)
    }
    return
  }
  app.setPath('userData', own)
}
