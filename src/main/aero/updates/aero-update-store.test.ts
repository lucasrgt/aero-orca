import { expect, it } from 'vitest'
import { AERO_BUILD_LOCK_STALE_MS } from '../../../shared/aero/updates/aero-update-identity'
import { isAeroInstallFolder, isLockHeld, resolveAeroUpdatePaths } from './aero-update-store'

const NOW = 1_800_000_000_000
const alive = () => true
const dead = () => false

it('treats a build lock as held only while its process lives and it is younger than the stale limit', () => {
  const lock = (startedAt: number) => JSON.stringify({ pid: 10, startedAt })
  expect(isLockHeld(lock(NOW - 1000), NOW, alive)).toBe(true)
  expect(isLockHeld(lock(NOW - 1000), NOW, dead)).toBe(false)
  // A reused pid under an old lock must not hold the build forever.
  expect(isLockHeld(lock(NOW - AERO_BUILD_LOCK_STALE_MS - 1), NOW, alive)).toBe(false)
  expect(isLockHeld('{"pid":10}', NOW, alive)).toBe(false)
  expect(isLockHeld('not json', NOW, alive)).toBe(false)
})

it('swaps only the default install folder or one carrying the install marker', () => {
  const paths = resolveAeroUpdatePaths(
    { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' },
    'C:\\Users\\a\\AppData\\Local\\Programs\\aero-orca\\Orca.exe',
    'C:\\x\\resources'
  )
  expect(paths.defaultInstallDir).toBe('C:\\Users\\a\\AppData\\Local\\Programs\\aero-orca')
  const check = (installDir: string, markerPresent = false) =>
    isAeroInstallFolder({
      installDir,
      defaultInstallDir: paths.defaultInstallDir,
      markerPresent
    })
  expect(check(paths.installDir)).toBe(true)
  expect(check('c:\\users\\A\\appdata\\local\\programs\\AERO-ORCA\\')).toBe(true)
  expect(check('C:\\Users\\a\\dev\\orca\\out')).toBe(false)
  expect(check('D:\\portable\\Aero', true)).toBe(true)
  expect(
    isAeroInstallFolder({ installDir: 'C:\\x', defaultInstallDir: '', markerPresent: false })
  ).toBe(false)
})
