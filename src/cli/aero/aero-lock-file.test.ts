import type * as Fs from 'node:fs/promises'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { withAeroInboxLock } from './aero-knowledge-lock'

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof Fs>()
  return { ...actual, open: vi.fn(actual.open) }
})

const platform = process.platform
let directory: string

function refuse(times: number): void {
  for (let index = 0; index < times; index += 1) {
    vi.mocked(open).mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'EPERM' }))
  }
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'aero-lock-'))
})
afterEach(async () => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.mocked(open).mockReset()
  await rm(directory, { recursive: true, force: true })
})

it('waits out a passing Windows refusal, and names a folder that keeps refusing', async () => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
  refuse(3)
  expect(await withAeroInboxLock(directory, 'k', async () => 'ran')).toBe('ran')
  refuse(1000)
  await expect(
    withAeroInboxLock(directory, 'k', async () => 'ran', { timeoutMs: 100 })
  ).rejects.toThrow('the inbox cannot be written to')
})

it('takes the same refusal for final elsewhere', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  refuse(1)
  await expect(withAeroInboxLock(directory, 'k', async () => 'ran')).rejects.toThrow('refused')
})
