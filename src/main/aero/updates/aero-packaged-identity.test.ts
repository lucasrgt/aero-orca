import { join } from 'node:path'
import { expect, it } from 'vitest'
import { applyAeroPackagedUserData } from './aero-packaged-identity'

function fakeApp(switches: Record<string, string>) {
  const paths = new Map<string, string>([['appData', join('roaming')]])
  return {
    paths,
    getPath: (name: string) => paths.get(name) ?? '',
    setPath: (name: string, value: string) => void paths.set(name, value),
    commandLine: {
      hasSwitch: (name: string) => name in switches,
      getSwitchValue: (name: string) => switches[name] ?? ''
    }
  }
}

it('gives a packaged build its own profile next to upstream Orca, unless a profile was passed explicitly', () => {
  const app = fakeApp({})
  applyAeroPackagedUserData(app)
  expect(app.paths.get('userData')).toBe(join('roaming', 'aero-orca'))
  const explicit = fakeApp({ 'user-data-dir': join('somewhere', 'proof-profile') })
  applyAeroPackagedUserData(explicit)
  expect(explicit.paths.has('userData')).toBe(false)
})

it('redirects an explicit --user-data-dir that names upstream Orca’s own profile', () => {
  for (const value of [join('roaming', 'orca'), join('roaming', 'ORCA')]) {
    const app = fakeApp({ 'user-data-dir': value })
    applyAeroPackagedUserData(app)
    expect(app.paths.get('userData')).toBe(join('roaming', 'aero-orca'))
  }
})
