import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { applyAeroImport, AERO_APPLY_RECEIPT } from './aero-import-apply'
import { readSavedAeroAutonomyControl } from '../autonomy/aero-autonomy-store'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'aero-apply-'))
  roots.push(root)
  const stage = join(root, 'aero-rehearsal-x')
  const profile = join(root, 'data', 'aero-orca')
  const projectPath = join(root, 'project')
  await mkdir(join(stage, 'source-profile'), { recursive: true })
  await mkdir(projectPath, { recursive: true })
  const write = (path: string, value: unknown) =>
    writeFile(join(stage, path), typeof value === 'string' ? value : JSON.stringify(value))
  await write('aero-migration-receipt.json', {
    schema: 1,
    status: 'staged',
    createdAt: '2026-01-01T00:00:00.000Z',
    projects: [{ id: 'aero-1', sourceId: 'proj', repoId: 'aero-1', folder: projectPath }]
  })
  await write('orca-data.json', {
    schemaVersion: 1,
    repos: [{ id: 'aero-1', path: projectPath }],
    settings: { telemetry: { optedIn: false } }
  })
  await write('source-profile/ui-language.json', { language: 'pt-BR' })
  await write('source-profile/autopilot.json', { repos: { proj: 'merge', gone: 'pr' } })
  const options = {
    stage,
    profile,
    dryRun: false,
    refusedProfiles: [join(root, 'data', 'orca')],
    isProfileRunning: async () => false
  }
  return { root, stage, profile, projectPath, options }
}

it('builds a fresh profile from the stage and leaves the stage alone', async () => {
  const { stage, profile, projectPath, options } = await fixture()
  const before = await readFile(join(stage, 'orca-data.json'), 'utf8')
  const report = await applyAeroImport(options)
  expect(report.grants.find((grant) => grant.sourceId === 'proj')?.status).toBe('grant')
  expect(report.grants.find((grant) => grant.sourceId === 'gone')?.status).toBe('skipped')
  const data = JSON.parse(await readFile(join(profile, 'orca-data.json'), 'utf8'))
  expect(data.settings).toMatchObject({ uiLanguage: 'pt' })
  expect(data.repos[0].path).toBe(projectPath)
  const control = await readSavedAeroAutonomyControl(profile)
  expect(Object.values(control.grants)).toEqual(['merge'])
  expect(control.history[0].note).toContain('proj')
  const receipt = JSON.parse(await readFile(join(profile, AERO_APPLY_RECEIPT), 'utf8'))
  expect(receipt.staysInAeroFortress.join(' ')).toContain('built-in skills: not imported')
  expect(await readFile(join(stage, 'orca-data.json'), 'utf8')).toBe(before)
  expect(await readdir(join(profile, '..'))).toEqual(['aero-orca'])
})

it('writes nothing on a dry run', async () => {
  const { profile, options } = await fixture()
  const report = await applyAeroImport({ ...options, dryRun: true })
  expect(report.dryRun).toBe(true)
  expect(await stat(profile).catch(() => null)).toBeNull()
})

it('accepts an empty target folder and refuses one with any content', async () => {
  const { profile, options } = await fixture()
  await mkdir(profile, { recursive: true })
  await applyAeroImport(options)
  expect((await stat(join(profile, AERO_APPLY_RECEIPT))).isFile()).toBe(true)
  await expect(applyAeroImport({ ...options, dryRun: true })).rejects.toThrow('not empty')
})

it('refuses a running app, the upstream profile and a stage-overlapping target before writing', async () => {
  const { root, stage, options } = await fixture()
  await expect(
    applyAeroImport({ ...options, isProfileRunning: async (path) => path !== stage })
  ).rejects.toThrow('running')
  await expect(
    applyAeroImport({ ...options, profile: join(root, 'data', 'orca') })
  ).rejects.toThrow('upstream')
  await expect(applyAeroImport({ ...options, profile: join(stage, 'inner') })).rejects.toThrow(
    'outside the stage'
  )
  expect(await readdir(join(root, 'data')).catch(() => [])).toEqual([])
})

it('refuses targets inside the upstream profile, by path or through a link', async () => {
  const { root, options } = await fixture()
  const upstream = join(root, 'data', 'orca')
  await mkdir(join(upstream, 'nested'), { recursive: true })
  await expect(
    applyAeroImport({ ...options, profile: join(upstream, 'nested', 'fresh') })
  ).rejects.toThrow('upstream')
  const link = join(root, 'data', 'looks-innocent')
  await symlink(upstream, link, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(applyAeroImport({ ...options, profile: join(link, 'fresh') })).rejects.toThrow(
    'upstream'
  )
  await expect(applyAeroImport({ ...options, profile: link })).rejects.toThrow('upstream')
  expect(await readdir(upstream)).toEqual(['nested'])
})

it('refuses a stage that an app already opened', async () => {
  const { stage, options } = await fixture()
  await writeFile(join(stage, 'aero-adoption-receipt.json'), '{}')
  await expect(applyAeroImport(options)).rejects.toThrow('stage again')
  await rm(join(stage, 'aero-adoption-receipt.json'))
  await writeFile(join(stage, 'orca-runtime.json'), '{}')
  await expect(applyAeroImport(options)).rejects.toThrow('stage again')
  await rm(join(stage, 'orca-runtime.json'))
  await expect(
    applyAeroImport({ ...options, isProfileRunning: async (path) => path === stage })
  ).rejects.toThrow('stage again')
})

it('leaves no half profile and reports the original error when the last step fails', async () => {
  const { profile, stage, options } = await fixture()
  // The receipt is written exclusively, so a copy that already holds one fails at the last step.
  await writeFile(join(stage, AERO_APPLY_RECEIPT), '{}')
  await expect(applyAeroImport(options)).rejects.toThrow('EEXIST')
  expect(await readdir(join(profile, '..'))).toEqual([])
})

const AF_SETTINGS = {
  enabled: true,
  night_window: '00:00-06:00',
  repos: { proj: 'merge' },
  credit: { reserve_pct: 40, margin_pct: 1, weekday_pace_pct: 20, ask_first: true },
  approval_repos: ['proj'],
  priority: ['proj']
}

it('carries the budgets and the approval cap, and reports every autonomy setting', async () => {
  const { stage, profile, options } = await fixture()
  await writeFile(join(stage, 'source-profile', 'autopilot.json'), JSON.stringify(AF_SETTINGS))
  await writeFile(join(stage, 'source-profile', 'quota-alerts.json'), '{"sessionPct":95}')
  const report = await applyAeroImport(options)
  const control = await readSavedAeroAutonomyControl(profile)
  expect(control.budget.weeklyPct).toBe(59)
  expect(control.credit?.freePct).toBe(59)
  expect(Object.values(control.grants)).toEqual(['pr'])
  expect(control.stop.engaged).toBe(false)
  expect(control.budget.temporary).toBeNull()
  expect(control.history.map((entry) => entry.action).sort()).toEqual([
    'budget',
    'free-budget',
    'grant'
  ])
  const statuses = new Set(report.autonomySettings.map((entry) => entry.status))
  expect(
    [...statuses].every((status) => ['carried', 'converted', 'skipped'].includes(status))
  ).toBe(true)
  expect(report.autonomySettings.map((entry) => entry.setting)).toEqual(
    expect.arrayContaining([
      'enabled',
      'priority',
      'night_window',
      'quota-alerts.json',
      'repos',
      'telegram.json'
    ])
  )
  const saved = JSON.parse(await readFile(join(profile, AERO_APPLY_RECEIPT), 'utf8'))
  expect(saved.autonomySettings).toEqual(report.autonomySettings)
})

it('carries the budgets and keeps the grants when the master switch was off', async () => {
  const { stage, profile, options } = await fixture()
  await writeFile(
    join(stage, 'source-profile', 'autopilot.json'),
    JSON.stringify({ ...AF_SETTINGS, enabled: false, approval_repos: [] })
  )
  await applyAeroImport(options)
  const control = await readSavedAeroAutonomyControl(profile)
  expect(control.budget.weeklyPct).toBe(59)
  expect(control.credit?.freePct).toBe(59)
  expect(Object.values(control.grants)).toEqual(['merge'])
})

it('imports no budget from an invalid value and writes nothing on a dry run', async () => {
  const { stage, profile, options } = await fixture()
  await writeFile(
    join(stage, 'source-profile', 'autopilot.json'),
    JSON.stringify({ ...AF_SETTINGS, credit: { reserve_pct: 500 } })
  )
  const dry = await applyAeroImport({ ...options, dryRun: true })
  expect(dry.autonomySettings.some((entry) => entry.status === 'skipped' && entry.orca)).toBe(true)
  expect(await stat(profile).catch(() => null)).toBeNull()
  await applyAeroImport(options)
  const control = await readSavedAeroAutonomyControl(profile)
  expect(control.budget.weeklyPct).toBeNull()
  expect(control.credit).toBeUndefined()
})

it('imports no grant and the default budgets from a file AeroFortress itself would ignore', async () => {
  const { stage, profile, options } = await fixture()
  await writeFile(
    join(stage, 'source-profile', 'autopilot.json'),
    JSON.stringify({ ...AF_SETTINGS, approval_repos: null, repos: { proj: 'deploy' } })
  )
  const report = await applyAeroImport(options)
  const control = await readSavedAeroAutonomyControl(profile)
  expect(control.grants).toEqual({})
  expect(control.budget.weeklyPct).toBe(59)
  expect(report.grants).toEqual([])
  expect(
    report.autonomySettings.find((entry) => entry.setting === 'autopilot.json')?.reason
  ).toContain('would ignore this file')
})
