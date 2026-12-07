import { expect, it } from 'vitest'
import { shortcutNeedsWrite } from './aero-start-menu-shortcut'

const want = {
  target: 'C:\\Users\\a\\AppData\\Local\\Programs\\aero-orca\\Orca.exe',
  cwd: 'C:\\Users\\a\\AppData\\Local\\Programs\\aero-orca',
  appUserModelId: 'com.lucasrgt.aero-orca'
}

it('writes the shortcut only when it is missing or no longer matches this install and AUMID', () => {
  expect(shortcutNeedsWrite(null, want)).toBe('create')
  expect(shortcutNeedsWrite({ ...want, target: want.target.toUpperCase() }, want)).toBeNull()
  // The bootstrap shortcut cannot carry an AUMID, so the app replaces it.
  expect(shortcutNeedsWrite({ target: want.target, cwd: want.cwd }, want)).toBe('replace')
  expect(shortcutNeedsWrite({ ...want, target: 'D:\\elsewhere\\Orca.exe' }, want)).toBe('replace')
  expect(shortcutNeedsWrite({ ...want, appUserModelId: 'com.stablyai.orca' }, want)).toBe('replace')
})
