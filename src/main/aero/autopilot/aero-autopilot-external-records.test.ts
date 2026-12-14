import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  AERO_FORGED_VERIFIED_SHA,
  AERO_NO_VERIFIED_RECORD,
  readAeroFortressVerifiedDelivery
} from './aero-autopilot-external-records'

const PR = 'https://github.com/o/r/pull/7'
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const target = (extra: Record<string, string> = {}) => ({
  card: 'fix-the-thing-1a2b3c4d',
  pr: PR,
  branch: 'autopilot/fix-the-thing-1a2b3c4d',
  cardVerifiedSha: '',
  ...extra
})
const run = (head: string, extra: Record<string, unknown> = {}) => ({
  ws: 'ws1',
  board: 'autopilot',
  card: 'fix-the-thing-1a2b3c4d',
  pr: PR,
  branch: 'autopilot/fix-the-thing-1a2b3c4d',
  status: 'delivered',
  verification: { head, clean: true, tampered: false, checks: [] },
  ...extra
})
const merge = (sha: string, state = 'stopped', extra: Record<string, unknown> = {}) => ({
  id: 'm1',
  ws: 'ws1',
  card: 'fix-the-thing-1a2b3c4d',
  pr_url: PR,
  branch: 'autopilot/fix-the-thing-1a2b3c4d',
  base_branch: 'main',
  verified_sha: sha,
  base_sha: C,
  merge: { state },
  ...extra
})

let dir: string
const runs = (list: unknown[]) =>
  writeFile(join(dir, 'autopilot-runs.json'), JSON.stringify({ runs: list, extra: 1 }))
const merges = (list: unknown[]) =>
  writeFile(join(dir, 'autopilot-merges.json'), JSON.stringify({ merges: list }))

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aero-af-records-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test('the verified commit comes from the run history, matched by card, PR and branch', async () => {
  await runs([
    run(B, { card: 'another-card-00000000' }),
    run(B, { pr: 'https://github.com/o/r/pull/8' }),
    run(B, { branch: 'autopilot/elsewhere' }),
    run(A)
  ])
  await expect(readAeroFortressVerifiedDelivery(dir, target())).resolves.toEqual({
    ws: 'ws1',
    verifiedSha: A,
    queued: false
  })
})

test('the newest matching record wins', async () => {
  await runs([run(A), run(B)])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).verifiedSha).toBe(B)
  await merges([merge(A), merge(C)])
  const found = await readAeroFortressVerifiedDelivery(dir, target())
  expect(found).toMatchObject({ verifiedSha: C, baseBranch: 'main', queued: false })
})

test('a run whose verification saw tampering names no commit', async () => {
  await runs([run(A), run(B, { verification: { head: B, tampered: true } })])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).verifiedSha).toBe(A)
})

test('no record, a missing file or an empty one is refused as not on record', async () => {
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    AERO_NO_VERIFIED_RECORD
  )
  await writeFile(join(dir, 'autopilot-runs.json'), '  ')
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    AERO_NO_VERIFIED_RECORD
  )
})

test('an unreadable ledger is never an empty one: nothing is merged blind', async () => {
  await runs([run(A)])
  await writeFile(join(dir, 'autopilot-merges.json'), '{not json')
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    /autopilot-merges\.json does not parse.*nothing is merged blind/
  )
  await writeFile(join(dir, 'autopilot-merges.json'), JSON.stringify({ merges: 'nope' }))
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow('no merges list')
  await writeFile(join(dir, 'autopilot-merges.json'), JSON.stringify([1]))
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow('no merges list')
  await merges([])
  await writeFile(join(dir, 'autopilot-runs.json'), '[')
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    /autopilot-runs\.json does not parse/
  )
})

test('a path that is not a file is an unreadable ledger, not a missing one', async () => {
  await mkdir(join(dir, 'autopilot-merges.json'))
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    'autopilot-merges.json could not be read'
  )
})

test('a record of this delivery that fails the schema refuses; other damaged entries are skipped', async () => {
  await runs([run(A)])
  await merges([{ card: 7 }, null, merge(B, 'stopped', { ws: undefined })])
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    'a record of this delivery that does not parse'
  )
  await merges([{ card: 7 }, null, { card: 'other-card-00000000', pr_url: 5 }])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).verifiedSha).toBe(A)
  await runs([run(A), { card: 'fix-the-thing-1a2b3c4d', pr: PR, ws: 3 }])
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow('does not parse')
})

test('a short or malformed commit is not a record', async () => {
  await runs([run('abc1234'), run(`${A.slice(0, 39)}z`)])
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    AERO_NO_VERIFIED_RECORD
  )
})

test('a full commit written on the card that no record names is a forgery', async () => {
  await runs([run(A)])
  await expect(
    readAeroFortressVerifiedDelivery(dir, target({ cardVerifiedSha: B }))
  ).rejects.toThrow(AERO_FORGED_VERIFIED_SHA)
  // the card's copy that agrees, in any case, or a short one that cannot be compared, is fine
  await expect(
    readAeroFortressVerifiedDelivery(dir, target({ cardVerifiedSha: A.toUpperCase() }))
  ).resolves.toMatchObject({ verifiedSha: A })
  await expect(
    readAeroFortressVerifiedDelivery(dir, target({ cardVerifiedSha: 'abc123' }))
  ).resolves.toMatchObject({ verifiedSha: A })
})

test('the card alone is never a record', async () => {
  await expect(
    readAeroFortressVerifiedDelivery(dir, target({ cardVerifiedSha: A }))
  ).rejects.toThrow(AERO_NO_VERIFIED_RECORD)
})

test('the merge ledger says whether AeroFortress still owns the merge', async () => {
  await merges([merge(A, 'pending')])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).queued).toBe(true)
  await merges([merge(A, 'merging')])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).queued).toBe(true)
  await merges([merge(A, 'pending'), merge(A, 'stopped')])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).queued).toBe(false)
})

test('a quarantined workspace is refused, and an unreadable quarantine list quarantines all', async () => {
  await runs([run(A)])
  await writeFile(
    join(dir, 'autopilot-quarantine.json'),
    JSON.stringify({ other: 'x', ws1: 'repo not restored' })
  )
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    'the workspace is quarantined in AeroFortress (repo not restored); clear it there first'
  )
  await writeFile(join(dir, 'autopilot-quarantine.json'), JSON.stringify({ other: 'x' }))
  expect((await readAeroFortressVerifiedDelivery(dir, target())).ws).toBe('ws1')
  await writeFile(join(dir, 'autopilot-quarantine.json'), '{oops')
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    'quarantine list is unreadable'
  )
  await writeFile(join(dir, 'autopilot-quarantine.json'), JSON.stringify({ ws1: 5 }))
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    'quarantine list is unreadable'
  )
})

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-14T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const elsewhere = (extra: Record<string, unknown>) =>
  run(B, { card: 'other-card-00000000', status: 'running', ...extra })

test('a recent running AeroFortress run on the same workspace holds the merge back', async () => {
  await runs([run(A), elsewhere({ started_at: ago(HOUR) })])
  await expect(readAeroFortressVerifiedDelivery(dir, target(), NOW)).rejects.toThrow(
    /run is active on this repository; merge when it ends \(if no run is active, opening AeroFortress once clears it\)/
  )
  await runs([run(A), elsewhere({ started_at: ago(HOUR), ws: 'ws2' })])
  expect((await readAeroFortressVerifiedDelivery(dir, target(), NOW)).verifiedSha).toBe(A)
})

test('a running record older than any run can last is a dead process and is ignored', async () => {
  await runs([run(A), elsewhere({ started_at: ago(10 * HOUR) })])
  expect((await readAeroFortressVerifiedDelivery(dir, target(), NOW)).verifiedSha).toBe(A)
  await runs([run(A), elsewhere({ started_at: ago(8 * HOUR) })])
  await expect(readAeroFortressVerifiedDelivery(dir, target(), NOW)).rejects.toThrow('is active')
})

test('a running record with no readable start time keeps refusing and says why', async () => {
  for (const started_at of ['not a date', '']) {
    await runs([run(A), elsewhere({ started_at })])
    await expect(readAeroFortressVerifiedDelivery(dir, target(), NOW)).rejects.toThrow(
      /start time is unreadable.*opening AeroFortress once clears it/
    )
  }
  await runs([run(A), elsewhere({})])
  await expect(readAeroFortressVerifiedDelivery(dir, target(), NOW)).rejects.toThrow(
    'start time is unreadable'
  )
})

test('the base commit of the ledger entry is reported', async () => {
  await merges([merge(A)])
  expect(await readAeroFortressVerifiedDelivery(dir, target())).toMatchObject({
    ws: 'ws1',
    baseSha: C
  })
  await merges([merge(A, 'stopped', { base_sha: 'abc' })])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).baseSha).toBeUndefined()
})
