import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { z } from 'zod'
import { readGuardedFile } from '../aero-workspace-files'
import {
  interruptedAeroRuns,
  noteInterruptedAeroRun,
  settleInterruptedAeroRun
} from './aero-autopilot-interrupted'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'

const LockOwner = z.object({
  id: z.uuid(),
  pid: z.number().int().positive(),
  hostname: z.string(),
  phase: z.enum(['allocating', 'armed']).optional()
})

export async function readAeroAutopilotRunReceipt(
  dataDirectory: string,
  id: string
): Promise<unknown> {
  z.uuid().parse(id)
  const root = await realpath(dataDirectory)
  const read = await readGuardedFile(root, join(root, 'aero-autopilot', id, 'run.json'))
  if (read.status !== 'read') {
    throw new Error(
      'The interrupted run receipt is unavailable; delivery cannot be safely reconciled'
    )
  }
  const receipt: unknown = JSON.parse(read.text)
  if (z.object({ id: z.string() }).parse(receipt).id !== id) {
    throw new Error('The interrupted run receipt has a different identity')
  }
  return receipt
}

/** What this process last wrote for each of its runs; an edited or older receipt is not one of these. */
const receipts = new Map<string, string>()

/** True while the receipt on disk is the one this app session wrote. */
export async function isAeroRunReceiptOwn(dataDirectory: string, id: string): Promise<boolean> {
  const root = await realpath(dataDirectory)
  const read = await readGuardedFile(
    root,
    join(root, 'aero-autopilot', z.uuid().parse(id), 'run.json')
  )
  return read.status === 'read' && receipts.get(id) === read.text
}

async function readSlot(root: string): Promise<string | null> {
  const reading = await readGuardedFile(root, join(root, 'active.lock'))
  if (reading.status === 'missing') {
    return null
  }
  if (reading.status !== 'read' || reading.text.length > 4096) {
    throw new Error('Autopilot execution slot is unavailable or invalid')
  }
  return reading.text
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'ESRCH') {
        return false
      }
      if (error.code === 'EPERM') {
        return true
      }
    }
    throw error
  }
}

/** True while a run, or one that was interrupted and not recovered, holds the only execution slot. */
export async function isAeroAutopilotSlotHeld(dataDirectory: string): Promise<boolean> {
  const root = join(await realpath(dataDirectory), 'aero-autopilot')
  const raw = await readSlot(root)
  if (raw === null) {
    return (await interruptedAeroRuns(root)).size > 0
  }
  const owner = LockOwner.parse(JSON.parse(raw))
  const isHeld =
    owner.phase !== 'allocating' || owner.hostname !== hostname() || processAlive(owner.pid)
  if (isHeld && owner.pid !== process.pid) {
    await noteInterruptedAeroRun(root, owner.id)
  }
  return isHeld
}

export async function recoverAeroAutopilotSlot(
  dataDirectory: string,
  expectedId: string
): Promise<void> {
  z.uuid().parse(expectedId)
  const root = join(await realpath(dataDirectory), 'aero-autopilot')
  if ((await realpath(root)) !== root) {
    throw new Error('Autopilot recovery refused a changed data directory')
  }
  await withFileTransactionLock(
    join(root, 'recovery'),
    async () => {
      const lock = join(root, 'active.lock')
      const raw = await readSlot(root)
      if (raw === null) {
        await settleInterruptedAeroRun(root, expectedId)
        return
      }
      const owner = LockOwner.parse(JSON.parse(raw))
      if (
        owner.id !== expectedId ||
        owner.hostname !== hostname() ||
        (owner.pid !== process.pid && processAlive(owner.pid))
      ) {
        throw new Error('Autopilot recovery refused an active or unverifiable execution slot')
      }
      if ((await readSlot(root)) !== raw) {
        throw new Error('The Autopilot execution slot changed during recovery')
      }
      await rm(lock)
      await settleInterruptedAeroRun(root, expectedId)
    },
    { retries: 0 }
  )
}

export async function createAeroAutopilotRunStore(dataDirectory: string, source: string) {
  const parent = await realpath(dataDirectory)
  const inside = relative(source, parent)
  if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) {
    throw new Error('Autopilot run data must live outside the source repository')
  }
  const root = join(parent, 'aero-autopilot')
  await mkdir(root, { recursive: true, mode: 0o700 })
  if ((await lstat(root)).isSymbolicLink()) {
    throw new Error('Autopilot run data must be a real directory')
  }
  const lock = join(root, 'active.lock')
  const id = randomUUID()
  let token = JSON.stringify({
    id,
    pid: process.pid,
    hostname: hostname(),
    phase: 'allocating',
    at: new Date().toISOString()
  })
  await withFileTransactionLock(
    join(root, 'recovery'),
    async () => {
      const existing = await readSlot(root)
      if (existing !== null) {
        const owner = LockOwner.parse(JSON.parse(existing))
        if (
          owner.phase !== 'allocating' ||
          owner.hostname !== hostname() ||
          processAlive(owner.pid)
        ) {
          throw new Error(
            'Another Autopilot run holds the execution slot; recover an interrupted run from its card'
          )
        }
        if ((await readSlot(root)) !== existing) {
          throw new Error('The Autopilot execution slot changed during recovery')
        }
        await rm(lock)
      } else if ((await interruptedAeroRuns(root)).size > 0) {
        throw new Error('Recover the interrupted Autopilot run from its card before another one')
      }
      const handle = await open(lock, 'wx', 0o600)
      try {
        await handle.writeFile(token)
        await handle.sync()
      } catch (error) {
        await rm(lock, { force: true })
        throw error
      } finally {
        await handle.close()
      }
    },
    { retries: 0 }
  )
  const directory = join(root, id)
  let lastRecord: string | undefined
  try {
    await mkdir(directory, { mode: 0o700 })
  } catch (error) {
    await rm(lock)
    throw error
  }
  return {
    id,
    directory,
    arm: async () => {
      if ((await readSlot(root)) !== token) {
        throw new Error('Autopilot execution slot ownership changed')
      }
      token = JSON.stringify({ ...JSON.parse(token), phase: 'armed' })
      await writePluginFileAtomically(lock, token, { mode: 0o600 })
    },
    lockPath: lock,
    assertOwned: async () => {
      if ((await realpath(root)) !== root || (await readSlot(root)) !== token) {
        throw new Error('Autopilot execution slot ownership changed')
      }
      if (lastRecord !== undefined) {
        const current = await readGuardedFile(root, join(directory, 'run.json'))
        if (current.status !== 'read' || current.text !== lastRecord) {
          throw new Error('Autopilot run receipt changed outside its owner')
        }
      }
    },
    cleanupCode: async () => {
      const actualParent = await realpath(directory)
      if (actualParent !== directory) {
        throw new Error('Autopilot cleanup refused a changed run directory')
      }
      for (const name of ['worktree', 'repository']) {
        const target = await realpath(join(directory, name)).catch((error: unknown) => {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return null
          }
          throw error
        })
        if (target === null) {
          continue
        }
        const inside = relative(actualParent, target)
        if (!inside || inside.startsWith('..') || isAbsolute(inside)) {
          throw new Error('Autopilot cleanup refused a directory outside its run')
        }
        await rm(target, { recursive: true, force: true })
      }
    },
    write: async (record: Record<string, unknown>) => {
      if ((await realpath(directory)) !== directory || (await realpath(root)) !== root) {
        throw new Error('Autopilot run data directory changed identity')
      }
      const text = JSON.stringify({ id, ...record }, null, 2)
      await writePluginFileAtomically(join(directory, 'run.json'), text, { mode: 0o600 })
      lastRecord = text
      receipts.set(id, text)
    },
    release: async () => {
      if ((await readSlot(root)) !== token) {
        throw new Error('Autopilot execution slot ownership changed')
      }
      await rm(lock)
    }
  }
}
