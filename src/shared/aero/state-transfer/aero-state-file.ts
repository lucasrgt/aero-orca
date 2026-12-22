import { z } from 'zod'
import { AeroAutonomyLevel } from '../aero-autonomy-control'
import {
  AERO_CHAT_CLEANUP_MAX_DAYS,
  AERO_CHAT_CLEANUP_MIN_DAYS,
  type AeroChatCleanupSettings
} from '../aero-chat-cleanup'
import type { AeroAgentModes } from '../aero-agent-modes'
import {
  AERO_QUOTA_ALERT_MIN,
  AERO_QUOTA_ALERT_OFF,
  type AeroQuotaAlertSettings
} from '../aero-quota-alerts'
import { AeroSpendCaps } from '../aero-spend'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const AERO_STATE_FORMAT = 'aero-orca-state'
export const AERO_STATE_VERSION = 1
export const AERO_STATE_MAX_BYTES = 2 * 1024 * 1024

const path = lazyZodSchema(() => z.string().min(1).max(4096))
const percent = lazyZodSchema(() => z.number().finite().min(0).max(100))
const id = lazyZodSchema(() => z.string().min(1).max(500))
const time = lazyZodSchema(() => z.number().finite().positive())

/** The settings each app window keeps in its own storage. */
export const AeroWindowSettings = lazyZodSchema(() =>
  z.strictObject({
    chatCleanup: z.strictObject({
      enabled: z.boolean(),
      idleDays: z.number().int().min(AERO_CHAT_CLEANUP_MIN_DAYS).max(AERO_CHAT_CLEANUP_MAX_DAYS)
    }) satisfies z.ZodType<AeroChatCleanupSettings>,
    quotaAlerts: z.strictObject({
      session: z.number().int().min(AERO_QUOTA_ALERT_MIN).max(AERO_QUOTA_ALERT_OFF),
      weekly: z.number().int().min(AERO_QUOTA_ALERT_MIN).max(AERO_QUOTA_ALERT_OFF)
    }) satisfies z.ZodType<AeroQuotaAlertSettings>,
    sessionStrip: z.boolean(),
    newChatDialog: z.boolean()
  })
)
export type AeroWindowSettings = z.infer<typeof AeroWindowSettings>

const AgentModes = lazyZodSchema(
  () =>
    z.strictObject({
      noHesitation: z.boolean(),
      autoDecide: z.boolean(),
      autoFollowUp: z.boolean(),
      ship: z.enum(['off', 'commit', 'push']),
      economy: z.boolean(),
      grill: z.boolean(),
      single: z.boolean(),
      openSrc: z.boolean()
    }) satisfies z.ZodType<AeroAgentModes>
)

/** What of the autonomy controls travels: never Stop, the history, account ids or an approved block. */
export const AeroAutonomyTransfer = lazyZodSchema(() =>
  z.strictObject({
    grants: z.record(path, AeroAutonomyLevel),
    reportOnly: z.record(path, z.boolean()),
    weeklyPct: percent.nullable(),
    freePct: percent,
    spendCaps: AeroSpendCaps
  })
)
export type AeroAutonomyTransfer = z.infer<typeof AeroAutonomyTransfer>

const ScheduledMessage = lazyZodSchema(() =>
  z.strictObject({
    id,
    sessionId: id,
    worktreeId: z.string().min(1).max(4096),
    text: z.string().min(1).max(200_000),
    runAt: time,
    createdAt: time
  })
)

export const AeroStateSections = lazyZodSchema(() =>
  z.strictObject({
    window: AeroWindowSettings,
    quickCapture: z.boolean(),
    loopRotation: z.boolean(),
    agentModes: AgentModes,
    autonomy: AeroAutonomyTransfer,
    dataStores: z.array(z.strictObject({ project: path, store: path })).max(1000),
    scheduled: z.array(ScheduledMessage).max(1000)
  })
)
export type AeroStateSections = z.infer<typeof AeroStateSections>

const AeroStateAdded = lazyZodSchema(() =>
  z.strictObject({
    dataStores: z.array(z.strictObject({ project: path, store: path })).max(1000),
    scheduled: z.array(id).max(1000)
  })
)
export type AeroStateAdded = z.infer<typeof AeroStateAdded>

export const AeroStateFile = lazyZodSchema(() =>
  z.strictObject({
    format: z.literal(AERO_STATE_FORMAT),
    version: z.literal(AERO_STATE_VERSION),
    exportedAt: z.iso.datetime(),
    sections: AeroStateSections,
    /** Only in a backup: what the import after it added, so restoring takes it away again. */
    added: AeroStateAdded.optional()
  })
)
export type AeroStateFile = z.infer<typeof AeroStateFile>

export type AeroStateFileFailure =
  | 'too-big'
  | 'unreadable'
  | 'not-aero'
  | 'other-version'
  | 'invalid'

/** One text, checked whole: a file that is off anywhere changes nothing. */
export function parseAeroStateFile(
  text: string
): { ok: true; file: AeroStateFile } | { ok: false; failure: AeroStateFileFailure } {
  if (text.length > AERO_STATE_MAX_BYTES) {
    return { ok: false, failure: 'too-big' }
  }
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { ok: false, failure: 'not-aero' }
  }
  const head = z.looseObject({ format: z.literal(AERO_STATE_FORMAT), version: z.number() })
  const heading = head.safeParse(value)
  if (!heading.success) {
    return { ok: false, failure: 'not-aero' }
  }
  if (heading.data.version !== AERO_STATE_VERSION) {
    return { ok: false, failure: 'other-version' }
  }
  const file = AeroStateFile.safeParse(value)
  return file.success ? { ok: true, file: file.data } : { ok: false, failure: 'invalid' }
}

export type AeroStateValue = string | number | boolean | null

/** One thing an import changes; `key` names a setting and `subject` a project folder or a message. */
export type AeroStateChange =
  | { area: 'setting'; key: string; before: AeroStateValue; after: AeroStateValue }
  | { area: 'grant'; subject: string; before: AeroAutonomyLevel; after: AeroAutonomyLevel }
  | { area: 'report-only'; subject: string; before: boolean; after: boolean }
  /** The external folder, or null while the project keeps its own; shown so it can be judged. */
  | { area: 'data-store'; subject: string; before: string | null; after: string | null }
  /** `text` whole: it is sent to an agent when its time comes. */
  | { area: 'scheduled'; text: string; sessionId: string; runAt: number; removed: boolean }

export type AeroStateSkip = {
  area: 'grant' | 'report-only' | 'data-store' | 'scheduled'
  subject: string
  reason: 'missing-folder' | 'not-local' | 'store-unusable' | 'past' | 'too-far'
}

export type AeroStateImportPlan = {
  id: string
  exportedAt: string
  changes: AeroStateChange[]
  /** Would let Aero do more on its own than now, so only the user can set it. */
  withheld: AeroStateChange[]
  skipped: AeroStateSkip[]
}

export type AeroStateApplyResult =
  /** Something moved since the preview: nothing was written, look at the new plan first. */
  | { status: 'changed'; plan: AeroStateImportPlan }
  | { status: 'applied'; backup: string; window: AeroWindowSettings }
  | { status: 'no-backup' }
  | { status: 'partial'; backup: string }

export type AeroStateApi = {
  /** Null when the user closes the save dialog. */
  exportState: (window: AeroWindowSettings) => Promise<{ path: string; leftOut: number } | null>
  chooseImport: (
    window: AeroWindowSettings
  ) => Promise<AeroStateImportPlan | { failure: AeroStateFileFailure } | null>
  applyImport: (id: string, window: AeroWindowSettings) => Promise<AeroStateApplyResult>
}
