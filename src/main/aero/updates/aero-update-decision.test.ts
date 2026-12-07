import { expect, it } from 'vitest'
import {
  backgroundCheckDelay,
  deriveAeroUpdateStatus,
  parseRemoteHead,
  type AeroUpdateFacts
} from './aero-update-decision'

const RUNNING = 'a'.repeat(40)
const NEWER = 'b'.repeat(40)

function facts(overrides: Partial<AeroUpdateFacts> = {}): AeroUpdateFacts {
  return {
    packaged: true,
    platform: 'win32',
    runningVersion: '1.4.214',
    runningCommit: RUNNING,
    lastCheckedAt: null,
    remoteCommit: null,
    checking: false,
    applying: false,
    checkFailure: null,
    applyFailure: null,
    staged: null,
    build: null,
    buildActive: false,
    buildLogPath: null,
    ...overrides
  }
}

const phase = (overrides: Partial<AeroUpdateFacts>) =>
  deriveAeroUpdateStatus(facts(overrides)).phase

it('reads the remote head only for the exact ref asked', () => {
  const output = `${NEWER}\trefs/heads/main-old\n${RUNNING}\trefs/heads/main\n`
  expect(parseRemoteHead(output, 'refs/heads/main')).toBe(RUNNING)
  expect(parseRemoteHead('not a sha\trefs/heads/main', 'refs/heads/main')).toBeNull()
})

it('does nothing in development builds or off Windows', () => {
  expect(phase({ packaged: false, remoteCommit: NEWER })).toBe('development')
  expect(phase({ platform: 'linux', remoteCommit: NEWER })).toBe('unsupported')
})

it('offers an update only for a different commit, and a staged build wins over a plain offer', () => {
  expect(phase({ remoteCommit: RUNNING })).toBe('up-to-date')
  expect(phase({ remoteCommit: NEWER })).toBe('update-available')
  const staged = { sha: NEWER, version: '1.5.0', builtAt: 1 }
  expect(phase({ remoteCommit: NEWER, staged })).toBe('staged')
  expect(phase({ remoteCommit: NEWER, staged: { ...staged, sha: RUNNING } })).toBe(
    'update-available'
  )
})

it('reports a crashed build and does not let an older failure hide a newer commit', () => {
  const building = { state: 'building' as const, startedAt: 1 }
  expect(phase({ build: building, buildActive: true })).toBe('building')
  const crashed = deriveAeroUpdateStatus(facts({ build: building, buildActive: false }))
  expect(crashed.phase).toBe('failed')
  const failed = { state: 'failed' as const, sha: RUNNING, error: 'x', startedAt: 1 }
  expect(phase({ build: failed, remoteCommit: NEWER })).toBe('update-available')
  expect(phase({ build: { ...failed, sha: NEWER }, remoteCommit: NEWER })).toBe('failed')
})

it('spaces background checks by the interval after a recent check', () => {
  expect(backgroundCheckDelay(null, 1000, 600, 50)).toBe(50)
  expect(backgroundCheckDelay(900, 1000, 600, 50)).toBe(500)
  expect(backgroundCheckDelay(100, 1000, 600, 50)).toBe(50)
})
