import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { AERO_MAX_FILE_BYTES, readGuardedFile } from '../aero-workspace-files'
import {
  AeroAutonomyControl,
  AeroAutonomyLevel,
  defaultAeroAutonomyControl
} from '../../../shared/aero/aero-autonomy-control'

const percentage = z.number().finite().min(0).max(100)
export const AeroAutonomyMutation = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('grant'),
    level: AeroAutonomyLevel,
    note: z.string().max(4000)
  }),
  z.strictObject({ action: z.literal('stop'), engaged: z.boolean(), note: z.string().max(4000) }),
  z.strictObject({
    action: z.literal('budget'),
    pct: percentage.nullable(),
    note: z.string().max(4000)
  }),
  z.strictObject({
    action: z.literal('temporary'),
    cap: z.strictObject({ pct: percentage, until: z.number().finite().positive() }).nullable(),
    note: z.string().max(4000)
  })
])

export async function readAeroAutonomyControl(dataDirectory: string): Promise<AeroAutonomyControl> {
  const parent = await realpath(dataDirectory)
  const reading = await readGuardedFile(parent, join(parent, 'aero-autonomy', 'control.json'))
  if (reading.status === 'missing') {
    return defaultAeroAutonomyControl()
  }
  if (reading.status !== 'read') {
    throw new Error(
      'Aero autonomy controls are unreadable; repair the private control file before running'
    )
  }
  try {
    return AeroAutonomyControl.parse(JSON.parse(reading.text))
  } catch {
    throw new Error('Aero autonomy controls are invalid; the existing file has been preserved')
  }
}

export function aeroAutonomyRepoKey(root: string): string {
  return process.platform === 'win32' ? root.toLowerCase() : root
}

export async function mutateAeroAutonomyControl(
  dataDirectory: string,
  repo: string,
  given: unknown
): Promise<AeroAutonomyControl> {
  const input = AeroAutonomyMutation.parse(given)
  const parent = await realpath(dataDirectory),
    root = join(parent, 'aero-autonomy')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const assertRoot = async () => {
    if ((await lstat(root)).isSymbolicLink() || (await realpath(root)) !== root) {
      throw new Error('Aero autonomy refused a changed private data directory')
    }
  }
  await assertRoot()
  return withFileTransactionLock(join(root, 'control'), async () => {
    await assertRoot()
    const state = await readAeroAutonomyControl(parent)
    const at = new Date().toISOString(),
      key = aeroAutonomyRepoKey(repo)
    let before: string, after: string
    switch (input.action) {
      case 'grant':
        before = state.grants[key] ?? 'off'
        after = input.level
        state.grants[key] = input.level
        break
      case 'stop':
        before = String(state.stop.engaged)
        after = String(input.engaged)
        state.stop = { engaged: input.engaged, reason: input.note, at }
        break
      case 'budget':
        before = JSON.stringify(state.budget.weeklyPct)
        after = JSON.stringify(input.pct)
        state.budget.weeklyPct = input.pct
        break
      case 'temporary':
        if (input.cap && input.cap.until <= Date.now()) {
          throw new Error('A temporary autonomy cap must end in the future')
        }
        before = JSON.stringify(state.budget.temporary)
        after = JSON.stringify(input.cap)
        state.budget.temporary = input.cap
        break
    }
    state.history.push({
      id: randomUUID(),
      at,
      action: input.action,
      repo: key,
      note: input.note,
      before,
      after
    })
    let text = JSON.stringify(AeroAutonomyControl.parse(state), null, 2)
    // Stay readable under the guarded-read cap: older decisions move to an archive, never away.
    if (Buffer.byteLength(text) > AERO_MAX_FILE_BYTES / 2) {
      const archived = state.history.splice(0, Math.max(0, state.history.length - 100))
      await assertRoot()
      await writePluginFileAtomically(
        join(root, `history-${Date.now()}-${randomUUID()}.json`),
        JSON.stringify(archived, null, 2),
        { mode: 0o600 }
      )
      text = JSON.stringify(AeroAutonomyControl.parse(state), null, 2)
    }
    await assertRoot()
    await writePluginFileAtomically(join(root, 'control.json'), text, { mode: 0o600 })
    return state
  })
}
