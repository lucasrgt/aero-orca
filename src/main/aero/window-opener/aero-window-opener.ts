import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  decideAeroOpener,
  dueAeroOpenerSlot,
  nextAeroOpenerSlot,
  type AeroOpenerChange,
  type AeroOpenerCode,
  type AeroOpenerLast,
  type AeroOpenerStatus
} from '../../../shared/aero/aero-window-opener'
import {
  claimAeroOpenerSlot,
  configureAeroOpener,
  isAeroOpenerSlotDone,
  readAeroOpenerState,
  settleAeroOpenerSlot,
  type AeroOpenerAccount
} from './aero-window-opener-store'

const MINUTE_MS = 60_000
const RETRY_MS = 5 * MINUTE_MS

export type AeroOpenerServices = {
  dataDirectory: string
  now: () => number
  /** The app is quitting or installing an update. */
  closing: () => boolean
  /** The owner resumed unattended work in this app session. */
  armed: () => Promise<boolean>
  stopped: () => Promise<boolean>
  currentAccount: () => Promise<AeroOpenerAccount>
  /** Selects the login a request would use and reads its quota, freshly. */
  bind: () => Promise<{
    account: AeroOpenerAccount
    env: NodeJS.ProcessEnv
    limits: ProviderRateLimits | null
    /** Throws when the login or its reading is no longer the one that was bound. */
    assertCurrent: () => Promise<void>
  }>
  send: (env: NodeJS.ProcessEnv) => Promise<void>
}

/** The request certainly opened no window: it never left, or Claude answered with an error. */
export class AeroOpenerRefusedError extends Error {}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createAeroWindowOpener(services: AeroOpenerServices) {
  const { dataDirectory, now } = services
  let ticking = false,
    retry = { slot: '', at: 0 }

  const allowed = async () =>
    !services.closing() && (await services.armed()) && !(await services.stopped())

  const pass = async (): Promise<void> => {
    const state = await readAeroOpenerState(dataDirectory)
    const slot = state.enabled ? dueAeroOpenerSlot(state.schedule, now()) : undefined
    if (
      !slot ||
      slot.at < state.since ||
      isAeroOpenerSlotDone(state, slot.id) ||
      (retry.slot === slot.id && now() < retry.at) ||
      !(await allowed())
    ) {
      return
    }
    const settle = (
      outcome: AeroOpenerLast['outcome'],
      code: AeroOpenerCode,
      detail = '',
      freed = false
    ) =>
      settleAeroOpenerSlot(
        dataDirectory,
        { slot: slot.id, at: now(), outcome, code, detail },
        freed
      )
    const wait = async (code: AeroOpenerCode, until: number, detail = '') => {
      retry = { slot: slot.id, at: Math.max(until, now() + (until > now() ? 0 : RETRY_MS)) }
      await settle('waiting', code, detail)
    }
    let bound: Awaited<ReturnType<AeroOpenerServices['bind']>>
    try {
      bound = await services.bind()
    } catch (error) {
      await wait('usage', now(), message(error))
      return
    }
    if (bound.account.key !== state.account?.key) {
      await wait('account', now(), bound.account.email)
      return
    }
    const verdict = decideAeroOpener({
      slot,
      sentAt: state.sentAt,
      limits: bound.limits,
      now: now()
    })
    if (verdict.kind === 'wait') {
      await wait(verdict.code, verdict.until)
      return
    }
    if (verdict.kind === 'skip') {
      await settle('skipped', verdict.code)
      return
    }
    if (!(await claimAeroOpenerSlot(dataDirectory, slot.id, bound.account.key, now()))) {
      return
    }
    // Reading the quota takes seconds, long enough for the owner to press Stop.
    if (!(await allowed().catch(() => false))) {
      await settle('skipped', 'stopped', '', true)
      return
    }
    try {
      await bound.assertCurrent()
    } catch (error) {
      await settle('skipped', 'account', message(error), true)
      return
    }
    try {
      await services.send(bound.env)
    } catch (error) {
      // After a timeout the window may be open, so the guard stays until it would have ended.
      await settle('failed', 'error', message(error), error instanceof AeroOpenerRefusedError)
      return
    }
    await settle('sent', '')
  }

  /** Until when the next run may sleep, or null while switched off. */
  const nextWake = async (): Promise<number | null> => {
    const state = await readAeroOpenerState(dataDirectory)
    if (!state.enabled) {
      return null
    }
    const slot = dueAeroOpenerSlot(state.schedule, now())
    if (slot && slot.at >= state.since && !isAeroOpenerSlotDone(state, slot.id)) {
      return Math.max(MINUTE_MS, retry.slot === slot.id ? retry.at - now() : 0)
    }
    // Capped, so a changed clock or time zone is noticed.
    return Math.min(60 * MINUTE_MS, (nextAeroOpenerSlot(state.schedule, now()) ?? Infinity) - now())
  }

  const status = async (): Promise<AeroOpenerStatus> => {
    const state = await readAeroOpenerState(dataDirectory)
    const next = nextAeroOpenerSlot(state.schedule, now())
    return {
      enabled: state.enabled,
      schedule: state.schedule,
      ...(state.account ? { account: state.account.email } : {}),
      stopped: await services.stopped(),
      paused: !(await services.armed()),
      ...(state.enabled && next !== undefined ? { next } : {}),
      ...(state.last ? { last: state.last } : {})
    }
  }

  return {
    status,
    /** Answers how long to sleep until the next one, or null while switched off. */
    tick: async (): Promise<number | null> => {
      if (ticking) {
        return MINUTE_MS
      }
      ticking = true
      try {
        await pass()
        return await nextWake()
      } finally {
        ticking = false
      }
    },
    configure: async (change: AeroOpenerChange): Promise<AeroOpenerStatus> => {
      const before = await readAeroOpenerState(dataDirectory)
      const account = change.enabled && !before.enabled ? await services.currentAccount() : null
      await configureAeroOpener(dataDirectory, change, account, now())
      retry = { slot: '', at: 0 }
      return status()
    }
  }
}
