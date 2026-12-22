import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  AERO_OPENER_DEFAULT_SCHEDULE,
  AeroOpenerLast,
  AeroOpenerSchedule,
  aeroOpenerWindowEnd
} from '../../../shared/aero/aero-window-opener'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { readGuardedFile } from '../aero-workspace-files'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'

const Account = lazyZodSchema(() => z.strictObject({ key: z.string().min(1), email: z.string() }))
const State = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    enabled: z.boolean(),
    /** Only times after the last change count, so switching on never sends at once. */
    since: z.number().finite(),
    schedule: AeroOpenerSchedule,
    account: Account.nullable(),
    /** When the last request left, unless it is known to have failed. */
    sentAt: z.number().finite().nullable(),
    last: AeroOpenerLast.nullable()
  })
)
export type AeroOpenerState = z.infer<typeof State>
export type AeroOpenerAccount = z.infer<typeof Account>

/** A damaged state is an error, never a fresh one: it is what stops a second request. */
export async function readAeroOpenerState(dataDirectory: string): Promise<AeroOpenerState> {
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  const reading = await readGuardedFile(root, join(root, 'window-opener.json'))
  if (reading.status === 'missing') {
    return {
      version: 1,
      enabled: false,
      since: 0,
      schedule: AERO_OPENER_DEFAULT_SCHEDULE,
      account: null,
      sentAt: null,
      last: null
    }
  }
  if (reading.status !== 'read') {
    throw new Error('The window opener record cannot be read')
  }
  return State.parse(JSON.parse(reading.text))
}

async function change<T>(dataDirectory: string, apply: (state: AeroOpenerState) => T): Promise<T> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'window-opener'), async () => {
    const state = await readAeroOpenerState(dataDirectory)
    const result = apply(state)
    await assertRoot()
    await writePluginFileAtomically(
      join(root, 'window-opener.json'),
      JSON.stringify(state, null, 2),
      { mode: 0o600 }
    )
    return result
  })
}

/** `account` binds a login when the opener is switched on; later edits keep the bound one. */
export function configureAeroOpener(
  dataDirectory: string,
  next: { enabled: boolean; schedule: AeroOpenerSchedule },
  account: AeroOpenerAccount | null,
  now: number
): Promise<void> {
  return change(dataDirectory, (state) => {
    if (next.enabled && !state.enabled) {
      state.account = account
    }
    if (next.enabled && !state.account) {
      throw new Error('The Claude account of the window opener is unknown')
    }
    state.enabled = next.enabled
    state.since = now
    state.schedule = next.schedule
  })
}

export function isAeroOpenerSlotDone(state: AeroOpenerState, slot: string): boolean {
  return state.last?.slot === slot && state.last.outcome !== 'waiting'
}

/** Takes a time before the request leaves; false when another tick, app or change got there first. */
export function claimAeroOpenerSlot(
  dataDirectory: string,
  slot: string,
  accountKey: string,
  now: number
): Promise<boolean> {
  return change(dataDirectory, (state) => {
    if (
      !state.enabled ||
      state.account?.key !== accountKey ||
      isAeroOpenerSlotDone(state, slot) ||
      (state.sentAt !== null && now < aeroOpenerWindowEnd(state.sentAt))
    ) {
      return false
    }
    state.sentAt = now
    state.last = { slot, at: now, outcome: 'sending', code: '', detail: '' }
    return true
  })
}

/** Records what became of a time. `freed` opens the guard: the next time trusts a fresh reading. */
export function settleAeroOpenerSlot(
  dataDirectory: string,
  last: AeroOpenerLast,
  freed = false
): Promise<void> {
  return change(dataDirectory, (state) => {
    if (state.last?.slot === last.slot && ['sent', 'failed'].includes(state.last.outcome)) {
      return
    }
    state.last = { ...last, detail: last.detail.slice(0, 500) }
    if (freed) {
      state.sentAt = null
    }
  })
}
