import { z } from 'zod'

/**
 * The shape AeroFortress deserializes `constellation/autopilot.json` into (`AutopilotSettings` in
 * `autopilot_dispatch.rs` and `CreditPolicy` in `credit.rs`). serde reads the WHOLE file at once:
 * `#[serde(default)]` fills only fields that are missing, a wrong type or a `null` anywhere fails the
 * parse, and `load_settings_at` then falls back to the defaults (master switch off, every grant off, reserve
 * 40, margin 1). Unknown keys are allowed, as serde allows them here. Rust integers are `i64`, so a
 * number must be a safe integer (larger values fail closed). JSON.parse hides three things serde rejects,
 * all of which need a hand edit since AeroFortress writes the file through serde: a float written as
 * `40.0`, exponent form such as `1e1`, and a duplicated key (JSON.parse keeps the last one).
 */
const whole = z.number().int()
const names = z.array(z.string())
const credit = z.looseObject({
  reserve_pct: whole.optional(),
  weekday_pace_pct: whole.optional(),
  night_start: z.string().optional(),
  morning_end: z.string().optional(),
  free_window: z.string().optional(),
  margin_pct: whole.optional(),
  ask_first: z.boolean().optional()
})
const AeroAutopilotSettingsSchema = z.looseObject({
  enabled: z.boolean().optional(),
  night_window: z.string().optional(),
  idle_minutes: whole.optional(),
  session_max_pct: whole.optional(),
  max_run_minutes: whole.optional(),
  repos: z.record(z.string(), z.string()).optional(),
  digest_enabled: z.boolean().optional(),
  digest_time: z.string().optional(),
  issue_repos: names.optional(),
  credit: credit.optional(),
  priority: names.optional(),
  approval_repos: names.optional()
})
export type AeroAutopilotSettings = z.infer<typeof AeroAutopilotSettingsSchema>

export type AeroAutopilotSettingsReading =
  /** The stage has no file: nothing can be said about AeroFortress's settings. */
  | { status: 'missing' }
  /** AeroFortress itself would ignore the file; `reason` names where, never a value. */
  | { status: 'ignored'; reason: string }
  | { status: 'ok'; settings: AeroAutopilotSettings }

export function readAeroAutopilotSettings(text: string | null): AeroAutopilotSettingsReading {
  if (text === null) {
    return { status: 'missing' }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { status: 'ignored', reason: 'it is not valid JSON' }
  }
  const parsed = AeroAutopilotSettingsSchema.safeParse(json)
  if (parsed.success) {
    return { status: 'ok', settings: parsed.data }
  }
  const path = parsed.error.issues[0]?.path.join('.')
  return {
    status: 'ignored',
    reason: path ? `${path} has the wrong type` : 'it is not a JSON object'
  }
}
