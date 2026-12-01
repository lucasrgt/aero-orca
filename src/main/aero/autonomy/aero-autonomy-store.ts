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
  z.strictObject({ action: z.literal('free-budget'), pct: percentage, note: z.string().max(4000) }),
  z.strictObject({
    action: z.literal('work-block'),
    until: z.number().finite().positive().nullable(),
    note: z.string().max(4000)
  }),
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
  }),
  z.strictObject({
    action: z.literal('report-only'),
    enabled: z.boolean(),
    note: z.string().max(4000)
  })
])

/** The private autonomy directory, refused when it is a link or moved after it was opened. */
export async function openAeroAutonomyDirectory(dataDirectory: string) {
  const parent = await realpath(dataDirectory),
    root = join(parent, 'aero-autonomy')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const assertRoot = async () => {
    if ((await lstat(root)).isSymbolicLink() || (await realpath(root)) !== root) {
      throw new Error('Aero autonomy refused a changed private data directory')
    }
  }
  await assertRoot()
  return { parent, root, assertRoot }
}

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

const ownerActivityMutation = z.strictObject({
  action: z.literal('owner-activity'),
  accountId: z.string().min(1).max(4000),
  at: z.number().finite().nonnegative(),
  resetsAt: z.number().finite().positive(),
  weekStartsAt: z.number().finite().nonnegative(),
  note: z.string().max(4000)
})
const emptyCredit = (): NonNullable<AeroAutonomyControl['credit']> => ({
  freePct: 100,
  approvedUntil: null,
  ownerActivity: {}
})

export async function noteAeroOwnerActivity(
  dataDirectory: string,
  accountId: string,
  at: number,
  week: { resetsAt: number; weekStartsAt: number }
): Promise<void> {
  await changeControl(dataDirectory, '', {
    action: 'owner-activity',
    accountId,
    at,
    ...week,
    note: ''
  })
}

export async function mutateAeroAutonomyControl(
  dataDirectory: string,
  repo: string,
  given: unknown,
  quota?: { accountId: string; resetsAt: number }
): Promise<AeroAutonomyControl> {
  const input = AeroAutonomyMutation.parse(given)
  if (input.action === 'work-block' && input.until !== null) {
    if (!quota || !Number.isFinite(quota.resetsAt) || quota.resetsAt <= Date.now()) {
      throw new Error('A work block requires a verified current quota window')
    }
    return changeControl(
      dataDirectory,
      repo,
      { ...input, until: Math.min(input.until, quota.resetsAt) },
      quota
    )
  }
  return changeControl(dataDirectory, repo, input)
}
async function changeControl(
  dataDirectory: string,
  repo: string,
  given: unknown,
  quota?: { accountId: string; resetsAt: number }
): Promise<AeroAutonomyControl> {
  const input = z.union([AeroAutonomyMutation, ownerActivityMutation]).parse(given)
  const { parent, root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'control'), async () => {
    await assertRoot()
    const state = await readAeroAutonomyControl(parent)
    const at = new Date().toISOString(),
      key = aeroAutonomyRepoKey(repo)
    let before: string, after: string
    switch (input.action) {
      case 'owner-activity': {
        const now = Date.now(),
          weekStart = input.weekStartsAt
        if (input.at > now || input.at < weekStart || input.resetsAt <= now) {
          throw new Error('Owner activity is outside the current quota week')
        }
        state.credit ??= emptyCredit()
        const previous = state.credit.ownerActivity[input.accountId]
        if (previous !== undefined && previous >= weekStart && previous <= input.at) {
          return state
        }
        before = JSON.stringify(previous ?? null)
        after = String(input.at)
        state.credit.ownerActivity[input.accountId] = input.at
        break
      }
      case 'free-budget':
        state.credit ??= emptyCredit()
        before = String(state.credit.freePct)
        after = String(input.pct)
        state.credit.freePct = input.pct
        break
      case 'work-block':
        if (input.until !== null && input.until <= Date.now()) {
          throw new Error('An approved work block must end in the future')
        }
        state.credit ??= emptyCredit()
        before = JSON.stringify(state.credit.approvedUntil)
        after = JSON.stringify(input.until)
        state.credit.approvedUntil = input.until
        state.credit.approvedAccount = quota?.accountId
        state.credit.approvedReset = quota?.resetsAt
        break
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
      case 'report-only':
        state.reportOnly ??= {}
        before = String(state.reportOnly[key] === true)
        after = String(input.enabled)
        if (input.enabled) {
          state.reportOnly[key] = true
        } else {
          delete state.reportOnly[key]
        }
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
