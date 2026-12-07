import { afterEach, expect, it } from 'vitest'
import { resetAeroProfileDirName } from '../../shared/aero/profile/aero-profile-dir-name'
import { cliPlatformProfileDirName, isAeroInstallLayout } from './aero-cli-profile'

afterEach(resetAeroProfileDirName)

it('resolves the fork profile only from an install that ships the Aero update scripts', () => {
  expect(isAeroInstallLayout('C:\\x\\Orca.exe', (path) => path.endsWith('aero-update'))).toBe(true)
  expect(isAeroInstallLayout('C:\\x\\Orca.exe', () => false)).toBe(false)
  // A dev or test run executes node, which has no resources folder beside it.
  expect(cliPlatformProfileDirName(process.execPath)).toBe('orca')
  expect(cliPlatformProfileDirName('C:\\x\\Orca.exe', () => true)).toBe('aero-orca')
})
