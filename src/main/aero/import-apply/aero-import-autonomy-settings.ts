import { readAeroAutopilotSettings } from './aero-import-autopilot-schema'

/**
 * Plans the personal Autopilot and autonomy settings of AeroFortress (`constellation/autopilot.json`)
 * for Aero Orca. Pure: it reads text and returns what to write plus a report line for every setting.
 *
 * AeroFortress reads the whole file with serde: a wrong type or a `null` anywhere makes it ignore the
 * file and use its defaults, so the import does the same (no grants, reserve 40 and margin 1). Rules: an
 * invalid value is never repaired (AeroFortress clamps, the import skips it, and an invalid reserve or
 * margin skips both budgets). `enabled` is AeroFortress's UNATTENDED master switch; Orca switches
 * automatic runs per project and starts them off, so an import never makes work start by itself. The
 * budgets also bound the runs you start, so they are carried whatever `enabled` says.
 */

export type AutonomySettingStatus = 'carried' | 'converted' | 'skipped'
export type AutonomySettingReport = {
  /** The AeroFortress key. */
  setting: string
  /** Where it lands in Aero Orca, when it lands anywhere. */
  orca?: string
  status: AutonomySettingStatus
  /** The value, for numbers, switches and window times; list contents are never echoed. */
  value?: string
  reason: string
}
export type AutonomySettingsPlan = {
  report: AutonomySettingReport[]
  /** Workspace ids whose runs always needed approval. */
  approvalRepos: ReadonlySet<string>
  weeklyBudgetPct: number | null
  freeBudgetPct: number | null
}

const KNOWN_TOP = new Set([
  'enabled',
  'night_window',
  'idle_minutes',
  'session_max_pct',
  'max_run_minutes',
  'repos',
  'digest_enabled',
  'digest_time',
  'issue_repos',
  'credit',
  'priority',
  'approval_repos'
])
const KNOWN_CREDIT = new Set([
  'reserve_pct',
  'weekday_pace_pct',
  'night_start',
  'morning_end',
  'free_window',
  'margin_pct',
  'ask_first'
])
// Settings Aero Orca cannot hold: the reason says why, and what Orca does instead.
const NO_EQUIVALENT: Record<string, string> = {
  night_window:
    'No equivalent: automatic runs in Orca follow the credit windows, not the legacy night window',
  idle_minutes: 'No equivalent: Orca does not start work from your idle time',
  session_max_pct:
    'No equivalent: Orca starts automatic runs only below 85% of the 5-hour window (yours differs unless it is 85)',
  max_run_minutes:
    'No equivalent: Orca sets the time limit per run, or per project for automatic runs',
  digest_enabled: 'No equivalent: the morning digest is not ported',
  digest_time: 'No equivalent: the morning digest is not ported',
  issue_repos: 'No equivalent: Orca does not file accepted suggestions as GitHub issues',
  priority: 'No equivalent: automatic runs take projects in the order they have in Orca',
  // The fixed Orca windows, so the receipt shows how they differ from the AeroFortress value.
  'credit.weekday_pace_pct':
    "No equivalent: Orca's weekday pace is fixed at 20 points per weekday (yours differs unless it is 20)",
  'credit.night_start':
    "No equivalent: Orca's weekday nights are fixed at 22:00 to 08:00 (yours differs unless it is 22:00)",
  'credit.morning_end':
    "No equivalent: Orca's weekday nights are fixed at 22:00 to 08:00 (yours differs unless it is 08:00)",
  'credit.free_window':
    "No equivalent: Orca's free window is fixed at Friday 17:00 to Sunday 04:00 (yours differs unless it is the same)",
  'credit.ask_first':
    'No equivalent: Orca always asks for a work block outside its windows (yours differs when it was off)'
}
const SHOWN = new Set([
  'credit.weekday_pace_pct',
  'credit.night_start',
  'credit.morning_end',
  'credit.free_window',
  'credit.ask_first'
])
const shown = (name: string, value: unknown) =>
  SHOWN.has(name) && ['string', 'number', 'boolean'].includes(typeof value)
    ? { value: String(value) }
    : {}
const NOT_READ = 'Not read by AeroFortress itself either, so there is nothing to carry'
const QUOTA_ALERTS = 'No equivalent: Orca has no quota alert thresholds'
const TELEGRAM =
  'Not imported (no equivalent): Orca has no Telegram link; the file is never copied into the stage'

const NO_BUDGET = { weeklyBudgetPct: null, freeBudgetPct: null }
const integerIn = (value: unknown, min: number, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null

function planBudget(
  credit: Record<string, unknown>,
  report: AutonomySettingReport[]
): Pick<AutonomySettingsPlan, 'weeklyBudgetPct' | 'freeBudgetPct'> {
  // AeroFortress fills a missing value with its own default (40 and 1); so does the import.
  const reserve = integerIn(credit.reserve_pct === undefined ? 40 : credit.reserve_pct, 0, 95)
  const margin = integerIn(credit.margin_pct === undefined ? 1 : credit.margin_pct, 0, 10)
  const names = 'credit.reserve_pct + credit.margin_pct'
  if (reserve === null || margin === null) {
    const reason = 'Invalid value (reserve is 0 to 95, margin 0 to 10, whole numbers): not carried'
    report.push(
      { setting: names, orca: 'free-window budget', status: 'skipped', reason },
      { setting: names, orca: 'weekly budget', status: 'skipped', reason }
    )
    return NO_BUDGET
  }
  const ceiling = Math.max(0, 100 - reserve - margin)
  const value = `${ceiling}% (reserve ${reserve}%, margin ${margin}%)`
  report.push({
    setting: names,
    orca: 'free-window budget',
    status: 'converted',
    value,
    reason:
      ceiling === 100
        ? 'Ceiling is 100%, the Orca default; nothing to write'
        : 'AeroFortress let a free window reach 100 minus the margin; the import keeps the reserve there too (a deliberate tightening)'
  })
  report.push({
    setting: names,
    orca: 'weekly budget',
    status: 'converted',
    value,
    reason: '100 minus the reserve and the margin, the ceiling of a weekday night'
  })
  return { weeklyBudgetPct: ceiling, freeBudgetPct: ceiling }
}

function planApprovalRepos(
  value: readonly string[] | undefined,
  report: AutonomySettingReport[]
): ReadonlySet<string> {
  if (value !== undefined) {
    report.push({
      setting: 'approval_repos',
      orca: 'repository grants',
      status: 'converted',
      value: `${value.length} repositories`,
      reason:
        'Orca has no per-repository approval switch: these repositories are capped at the pr grant, so a human merges every card'
    })
  }
  return new Set(value)
}

export function planAeroAutonomySettings(
  autopilotText: string | null,
  quotaAlertsText: string | null
): AutonomySettingsPlan {
  const report: AutonomySettingReport[] = []
  report.push({ setting: 'telegram.json', status: 'skipped', reason: TELEGRAM })
  if (quotaAlertsText !== null) {
    report.push({ setting: 'quota-alerts.json', status: 'skipped', reason: QUOTA_ALERTS })
  }
  const reading = readAeroAutopilotSettings(autopilotText)
  if (reading.status === 'missing') {
    report.push({
      setting: 'autopilot.json',
      status: 'skipped',
      reason: 'The stage has no autopilot.json: no autonomy setting was imported'
    })
    return { report, approvalRepos: new Set(), ...NO_BUDGET }
  }
  if (reading.status === 'ignored') {
    report.push({
      setting: 'autopilot.json',
      status: 'skipped',
      reason: `AeroFortress itself would ignore this file (${reading.reason}) and use its defaults: every grant off, reserve 40, margin 1. The import does the same: no grants, and the budgets below come from those defaults`
    })
    return { report, approvalRepos: new Set(), ...planBudget({}, report) }
  }
  const settings = reading.settings
  if ('enabled' in settings) {
    report.push({
      setting: 'enabled',
      status: 'skipped',
      value: settings.enabled ? 'on' : 'off',
      reason:
        'Never carried: Orca switches automatic runs per project, and an import leaves them off. Turn them on in the Autonomy tab. The budgets below are carried either way'
    })
  }
  const credit = settings.credit ?? {}
  const budget = planBudget(credit, report)
  const approvalRepos = planApprovalRepos(settings.approval_repos, report)
  if ('repos' in settings) {
    report.push({
      setting: 'repos',
      orca: 'repository grants',
      status: 'carried',
      reason:
        'Per-repository grants, never higher than in AeroFortress; each outcome is in the grants list'
    })
  }
  for (const key of Object.keys(settings)) {
    if (!KNOWN_TOP.has(key)) {
      report.push({ setting: key, status: 'skipped', reason: NOT_READ })
    } else if (key in NO_EQUIVALENT) {
      report.push({ setting: key, status: 'skipped', reason: NO_EQUIVALENT[key] })
    }
  }
  for (const key of Object.keys(credit)) {
    const name = `credit.${key}`
    if (!KNOWN_CREDIT.has(key)) {
      report.push({ setting: name, status: 'skipped', reason: NOT_READ })
    } else if (name in NO_EQUIVALENT) {
      report.push({
        setting: name,
        status: 'skipped',
        ...shown(name, credit[key]),
        reason: NO_EQUIVALENT[name]
      })
    }
  }
  return { report, approvalRepos, ...budget }
}
