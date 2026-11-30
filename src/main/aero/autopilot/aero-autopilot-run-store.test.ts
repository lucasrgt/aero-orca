import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises'
import { tmpdir, hostname } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { createAeroAutopilotRunStore, recoverAeroAutopilotSlot } from './aero-autopilot-run-store'

test('slot tampering is detected before delivery and cleanup cannot follow an escaped repository', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-run-ownership-'))
  const source = join(root, 'source')
  const data = join(root, 'data')
  await mkdir(source)
  await mkdir(data)
  const slot = await createAeroAutopilotRunStore(data, source)
  try {
    await slot.write({ state: 'running' })
    await slot.assertOwned()
    const owner = await readFile(slot.lockPath, 'utf8')
    await writeFile(slot.lockPath, 'replaced')
    await expect(slot.assertOwned()).rejects.toThrow('ownership changed')
    await writeFile(slot.lockPath, owner)
    await writeFile(join(slot.directory, 'run.json'), '{}')
    await expect(slot.assertOwned()).rejects.toThrow('receipt changed')
    await writeFile(join(source, 'keep.txt'), 'preserved')
    await symlink(
      source,
      join(slot.directory, 'repository'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    await expect(slot.cleanupCode()).rejects.toThrow('outside its run')
    expect(await readFile(join(source, 'keep.txt'), 'utf8')).toBe('preserved')
  } finally {
    await slot.release()
    await rm(root, { recursive: true, force: true })
  }
})

test('dead allocating slots are reclaimed but armed and unverifiable owners remain blocked', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-run-crash-'))
  const source = join(root, 'source'),
    data = join(root, 'data')
  await mkdir(source)
  await mkdir(data)
  const first = await createAeroAutopilotRunStore(data, source)
  const token = JSON.parse(await readFile(first.lockPath, 'utf8'))
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('Process is gone'), { code: 'ESRCH' })
  })
  try {
    await writeFile(
      first.lockPath,
      JSON.stringify({ ...token, pid: 2147483647, hostname: hostname() })
    )
    const second = await createAeroAutopilotRunStore(data, source)
    await second.arm()
    await expect(createAeroAutopilotRunStore(data, source)).rejects.toThrow(
      'holds the execution slot'
    )
    // A starting card can recover an armed dead slot before the first receipt exists.
    await recoverAeroAutopilotSlot(data, second.id)
    const third = await createAeroAutopilotRunStore(data, source)
    kill.mockImplementation(() => {
      throw new RangeError('Invalid PID')
    })
    await expect(createAeroAutopilotRunStore(data, source)).rejects.toThrow('Invalid PID')
    await third.release()
  } finally {
    kill.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})
