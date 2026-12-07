import { afterEach, expect, it } from 'vitest'
import {
  declareAeroProfileDirName,
  getPlatformProfileDirName,
  resetAeroProfileDirName
} from './aero-profile-dir-name'

afterEach(resetAeroProfileDirName)

it('keeps upstream’s profile folder until an Aero install declares itself, for every module copy in the process', () => {
  expect(getPlatformProfileDirName()).toBe('orca')
  declareAeroProfileDirName()
  expect(getPlatformProfileDirName()).toBe('aero-orca')
  // The flag lives on globalThis, so a separately bundled copy of this module reads the same answer.
  expect(Object.getOwnPropertyDescriptor(globalThis, Symbol.for('aero.profile'))?.value).toBe(true)
})
