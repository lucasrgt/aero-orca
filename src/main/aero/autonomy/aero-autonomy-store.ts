import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import {
  AeroAutonomyControl,
  AeroAutonomyLevel,
  defaultAeroAutonomyControl
} from '../../../shared/aero/aero-autonomy-control'
import { AeroDispatchLimits } from '../../../shared/aero/aero-autopilot-dispatch'
import { writeAeroArchivedJson } from './aero-authority-guard'
import {
  forgetDamagedAeroAuthorityFile,
  isAeroAuthorityArmed,
  noticeAeroStopOnDisk,
  readAeroAuthorityFile
} from './aero-authority-memory'
import { announceAeroAutonomyControlChange } from './aero-autonomy-control-signal'
import { aeroAutonomyRepoKey, pinAeroPolicy } from './aero-policy-pins'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

const percentage = z.number().finite().min(0).max(100)
export const AeroAutonomyMutation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('free-budget'), pct: percentage, note: z.string().max(4000) }),
  z.strictObject({
    action: z.literal('work-block'),
    until: z.number().finite().positive().nullable(),
    /** Change only the block this history entry started; otherwise leave the controls as they are. */
    onlyIf: z.uuid().optional(),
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

export { aeroAutonomyRepoKey }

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

/** What the owner last saved. It allows nothing until this app session is armed. */
export async function readSavedAeroAutonomyControl(
  dataDirectory: string
): Promise<AeroAutonomyControl> {
  const root = join(await realpath(dataDirectory), 'aero-autonomy')
  const reading = await readAeroAuthorityFile(root, 'control')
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
    forgetDamagedAeroAuthorityFile(root, 'control')
    throw new Error('Aero autonomy controls are invalid; the existing file has been preserved')
  }
}

export async function isAeroAutonomyArmed(dataDirectory: string): Promise<boolean> {
  return isAeroAuthorityArmed(join(await realpath(dataDirectory), 'aero-autonomy'))
}

/**
 * The controls in force, from this process's memory. Until the owner resumes unattended work after an
 * app start, nothing saved is in force except Stop.
 */
export async function readAeroAutonomyControl(dataDirectory: string): Promise<AeroAutonomyControl> {
  const root = join(await realpath(dataDirectory), 'aero-autonomy')
  if (await noticeAeroStopOnDisk(root)) {
    announceAeroAutonomyControlChange()
  }
  const state = await readSavedAeroAutonomyControl(dataDirectory)
  if (await isAeroAuthorityArmed(root)) {
    return state
  }
  return {
    ...state,
    grants: {},
    dispatch: {},
    budget: { weeklyPct: null, temporary: null },
    ...(state.credit ? { credit: { ...state.credit, approvedUntil: null } } : {})
  }
}

const ownerActivityMutation = z.strictObject({
  action: z.literal('owner-activity'),
  accountId: z.string().min(1).max(4000),
  at: z.number().finite().nonnegative(),
  resetsAt: z.number().finite().positive(),
  weekStartsAt: z.number().finite().nonnegative(),
  note: z.string().max(4000)
})
const dispatchMutation = lazyZodSchema(() =>
  z.strictObject({
    action: z.literal('dispatch'),
    limits: AeroDispatchLimits.nullable(),
    note: z.string().max(4000)
  })
)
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

/** Switches the automatic dispatcher of one project; its own path, so only a full-trust caller reaches it. */
export async function setAeroDispatchLimits(
  dataDirectory: string,
  repo: string,
  limits: AeroDispatchLimits | null
): Promise<void> {
  if (!repo) {
    throw new Error('Choose a project before switching its automatic runs')
  }
  await changeControl(dataDirectory, repo, { action: 'dispatch', limits, note: '' })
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
  const input = z
    .union([AeroAutonomyMutation, ownerActivityMutation, dispatchMutation])
    .parse(given)
  if (
    (input.action === 'grant' && input.level !== 'off') ||
    (input.action === 'dispatch' && input.limits !== null)
  ) {
    await pinAeroPolicy(repo)
  }
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  const { parent, root, assertRoot } = directory
  const changed = await withFileTransactionLock(join(root, 'control'), async () => {
    await assertRoot()
    const state = await readSavedAeroAutonomyControl(parent)
    const at = new Date().toISOString(),
      key = aeroAutonomyRepoKey(repo),
      id = randomUUID()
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
        if (input.onlyIf !== undefined && state.credit?.approvedEntry !== input.onlyIf) {
          return state
        }
        state.credit ??= emptyCredit()
        before = JSON.stringify(state.credit.approvedUntil)
        after = JSON.stringify(input.until)
        state.credit.approvedUntil = input.until
        state.credit.approvedAccount = quota?.accountId
        state.credit.approvedReset = quota?.resetsAt
        if (input.until === null) {
          delete state.credit.approvedEntry
        } else {
          state.credit.approvedEntry = id
        }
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
      case 'dispatch':
        state.dispatch ??= {}
        before = JSON.stringify(state.dispatch[key] ?? null)
        after = JSON.stringify(input.limits)
        if (input.limits) {
          state.dispatch[key] = input.limits
        } else {
          delete state.dispatch[key]
        }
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
      id,
      at,
      action: input.action,
      repo: key,
      note: input.note,
      before,
      after
    })
    await writeAeroArchivedJson(directory, 'control', 'history', state.history, 100, () =>
      JSON.stringify(AeroAutonomyControl.parse(state), null, 2)
    )
    return state
  })
  announceAeroAutonomyControlChange()
  return changed
}
