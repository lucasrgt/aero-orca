import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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

test('no record, a missing file or a damaged file is refused with the same reason', async () => {
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    AERO_NO_VERIFIED_RECORD
  )
  await writeFile(join(dir, 'autopilot-runs.json'), '{not json')
  await writeFile(join(dir, 'autopilot-merges.json'), JSON.stringify({ merges: 'nope' }))
  await expect(readAeroFortressVerifiedDelivery(dir, target())).rejects.toThrow(
    AERO_NO_VERIFIED_RECORD
  )
  await runs([{ card: 7 }, null, run(A)])
  expect((await readAeroFortressVerifiedDelivery(dir, target())).verifiedSha).toBe(A)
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
