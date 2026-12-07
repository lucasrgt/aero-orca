import { expect, it } from 'vitest'
import { mapAeroAutonomyGrants } from './aero-import-apply-mapping'
import { planAeroAutonomySettings } from './aero-import-autonomy-settings'

const project = { sourceId: 'proj', repoId: 'r1', path: 'C:/src/proj' }
const plan = (value: unknown, quota: string | null = null) =>
  planAeroAutonomySettings(typeof value === 'string' ? value : JSON.stringify(value), quota)
const line = (report: ReturnType<typeof plan>['report'], setting: string, orca?: string) =>
  report.find((entry) => entry.setting.includes(setting) && (!orca || entry.orca === orca))
// AeroFortress reads the whole file with serde: one wrong type anywhere and it uses its defaults.
const IGNORED = /AeroFortress itself would ignore this file/

it('carries the reserve as both budgets whether or not the master switch was on', () => {
  for (const enabled of [true, false, undefined]) {
    const result = plan({ enabled, credit: { reserve_pct: 30, margin_pct: 2 } })
    expect(result).toMatchObject({ weeklyBudgetPct: 68, freeBudgetPct: 68 })
    expect(line(result.report, 'reserve_pct', 'weekly budget')?.status).toBe('converted')
    expect(line(result.report, 'reserve_pct', 'free-window budget')?.status).toBe('converted')
  }
  const off = plan({ enabled: false, credit: { reserve_pct: 30, margin_pct: 2 } })
  expect(line(off.report, 'enabled')).toMatchObject({ status: 'skipped', value: 'off' })
  expect(line(off.report, 'enabled')?.reason).toContain('no unattended dispatcher')
})

it('explains the free-window ceiling as a deliberate tightening', () => {
  const result = plan({ credit: { reserve_pct: 30, margin_pct: 2 } })
  const reason = line(result.report, 'reserve_pct', 'free-window budget')?.reason
  expect(reason).toContain('100 minus the margin')
  expect(reason).toContain('deliberate tightening')
})

it('uses the AeroFortress defaults for a missing reserve and margin', () => {
  expect(plan({ enabled: true })).toMatchObject({ weeklyBudgetPct: 59, freeBudgetPct: 59 })
  expect(plan({})).toMatchObject({ weeklyBudgetPct: 59, freeBudgetPct: 59 })
  expect(plan({ enabled: true, credit: {} })).toMatchObject({ weeklyBudgetPct: 59 })
})

it('skips both budgets for a reserve or margin AeroFortress would clamp, instead of clamping', () => {
  for (const credit of [{ reserve_pct: 96 }, { reserve_pct: -1 }, { margin_pct: 11 }]) {
    const result = plan({ enabled: true, credit })
    expect(result).toMatchObject({ weeklyBudgetPct: null, freeBudgetPct: null })
    expect(result.report.every((entry) => entry.status === 'skipped' || !entry.orca)).toBe(true)
  }
})

it('A: approval_repos null makes AeroFortress ignore the file, so no grant gets through', () => {
  const text = JSON.stringify({ repos: { proj: 'deploy' }, approval_repos: null })
  expect(mapAeroAutonomyGrants(text, [project])).toEqual([])
  const reason = line(plan(text).report, 'autopilot.json')?.reason
  expect(reason).toMatch(IGNORED)
  expect(reason).toContain('approval_repos')
})

it('B: approval_repos as a string is ignored too, not read as "cap everything at pr"', () => {
  const text = JSON.stringify({ repos: { proj: 'deploy' }, approval_repos: 'x' })
  expect(mapAeroAutonomyGrants(text, [project])).toEqual([])
  expect(plan(text).approvalRepos.size).toBe(0)
})

it('C: enabled "true" with reserve 10 gives the AeroFortress defaults, not an 89% budget', () => {
  const text = JSON.stringify({
    enabled: 'true',
    repos: { proj: 'merge' },
    credit: { reserve_pct: 10 }
  })
  expect(mapAeroAutonomyGrants(text, [project])).toEqual([])
  const result = plan(text)
  expect(result).toMatchObject({ weeklyBudgetPct: 59, freeBudgetPct: 59 })
  expect(line(result.report, 'autopilot.json')?.reason).toMatch(IGNORED)
  expect(line(result.report, 'autopilot.json')?.reason).toContain('enabled')
})

it('ignores the file for any wrong type, a null or a float, and not for unknown keys', () => {
  for (const bad of [
    { enabled: null },
    { enabled: 'true' },
    { idle_minutes: 45.5 },
    { credit: { reserve_pct: 12.5 } },
    { credit: null },
    { credit: 'x' },
    { credit: [] },
    { credit: { reserve_pct: '40' } },
    { credit: { margin_pct: null } },
    { credit: { ask_first: 'yes' } },
    { repos: { proj: 1 } },
    { repos: [] },
    { priority: [1] },
    { issue_repos: null },
    { digest_time: 8 }
  ]) {
    const result = plan(bad)
    expect(line(result.report, 'autopilot.json')?.reason).toMatch(IGNORED)
    expect(result).toMatchObject({ weeklyBudgetPct: 59, freeBudgetPct: 59 })
    expect(mapAeroAutonomyGrants(JSON.stringify(bad), [project])).toEqual([])
  }
  const fine = plan({
    credit: { free_ceiling_pct: 100, staircase: [1], limit_override: null },
    surprise: []
  })
  expect(line(fine.report, 'autopilot.json')).toBeUndefined()
})

it('floors the budget at zero and treats a 100% free ceiling as the Orca default', () => {
  expect(plan({ enabled: true, credit: { reserve_pct: 95, margin_pct: 10 } })).toMatchObject({
    weeklyBudgetPct: 0,
    freeBudgetPct: 0
  })
  const open = plan({ enabled: true, credit: { reserve_pct: 0, margin_pct: 0 } })
  expect(open.weeklyBudgetPct).toBe(100)
  expect(line(open.report, 'reserve_pct', 'free-window budget')?.reason).toContain('nothing')
})

it('shows the AeroFortress window values beside the fixed Orca ones', () => {
  const result = plan({ credit: { night_start: '20:00', free_window: 'fri 17:00-mon 00:00' } })
  expect(line(result.report, 'credit.night_start')).toMatchObject({ value: '20:00' })
  expect(line(result.report, 'credit.night_start')?.reason).toContain('22:00 to 08:00')
  expect(line(result.report, 'credit.free_window')?.reason).toContain('Sunday 04:00')
})

it('lists Telegram as not imported even without an autopilot file', () => {
  for (const text of [null, '{}']) {
    const result = planAeroAutonomySettings(text, null)
    expect(line(result.report, 'telegram.json')?.reason).toMatch(/^Not imported \(no equivalent\)/)
  }
})

it('reports every setting Orca cannot hold, with its reason, and names no list contents', () => {
  const result = plan(
    {
      enabled: true,
      night_window: '00:00-06:00',
      idle_minutes: 45,
      session_max_pct: 100,
      max_run_minutes: 180,
      digest_enabled: true,
      digest_time: '08:00',
      issue_repos: ['secret-repo'],
      priority: ['secret-repo'],
      credit: {
        weekday_pace_pct: 20,
        night_start: '20:00',
        morning_end: '08:00',
        free_window: 'fri 17:00-mon 00:00',
        ask_first: true,
        free_ceiling_pct: 100,
        staircase: [20, 40]
      },
      surprise: true
    },
    '{"sessionPct":95,"weeklyPct":98}'
  )
  for (const name of [
    'night_window',
    'idle_minutes',
    'session_max_pct',
    'max_run_minutes',
    'digest_enabled',
    'digest_time',
    'issue_repos',
    'priority',
    'credit.weekday_pace_pct',
    'credit.night_start',
    'credit.morning_end',
    'credit.free_window',
    'credit.ask_first',
    'quota-alerts.json'
  ]) {
    expect(line(result.report, name)).toMatchObject({ status: 'skipped' })
    expect(line(result.report, name)?.reason).toMatch(/^No equivalent/)
  }
  for (const name of ['credit.free_ceiling_pct', 'credit.staircase', 'surprise']) {
    expect(line(result.report, name)).toMatchObject({ status: 'skipped' })
  }
  expect(JSON.stringify(result.report)).not.toContain('secret-repo')
  expect(result.report.every((entry) => entry.reason.length > 0)).toBe(true)
})

it('converts approval repositories', () => {
  const listed = plan({ approval_repos: ['clickfy'] })
  expect(listed.approvalRepos).toEqual(new Set(['clickfy']))
  expect(line(listed.report, 'approval_repos')?.status).toBe('converted')
})

it('imports nothing when the stage has no file, and uses the defaults for a corrupt one', () => {
  const missing = planAeroAutonomySettings(null, null)
  expect(missing).toMatchObject({ weeklyBudgetPct: null, freeBudgetPct: null })
  expect(line(missing.report, 'autopilot.json')?.reason).toContain('no autopilot.json')
  for (const text of ['not json', '[]', '"x"', 'null']) {
    const result = planAeroAutonomySettings(text, null)
    expect(result).toMatchObject({ weeklyBudgetPct: 59, freeBudgetPct: 59 })
    expect(line(result.report, 'autopilot.json')?.reason).toMatch(IGNORED)
    expect(mapAeroAutonomyGrants(text, [project])).toEqual([])
  }
})
