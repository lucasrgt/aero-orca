import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { applyAeroImport } from './aero-import-apply'
import { DEFINITIONS_PLAN_FILE } from './aero-import-definitions-plan-file'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const DESIGNER =
  '---\ndescription: ui\nmodel: claude-opus-5-5\nslugs: ui\n---\n\nYou are the designer.\n'
const DAILY =
  '---\nmodel: claude-sonnet-5-5\nschedule: daily 03:30\nslugs: [arch]\nskills: audit\n---\nReview the network.'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'aero-defs-apply-'))
  roots.push(root)
  const stage = join(root, 'aero-rehearsal-x')
  const profile = join(root, 'data', 'aero-orca')
  const agg = join(root, 'agg')
  const child = join(root, 'child')
  await mkdir(join(stage, 'source-profile'), { recursive: true })
  await mkdir(agg, { recursive: true })
  await mkdir(child, { recursive: true })
  const put = async (path: string, text: string) => {
    await mkdir(join(stage, path, '..'), { recursive: true })
    await writeFile(join(stage, path), text)
  }
  const mirror = (id: string) => join('projects', id, '.aerofortress')
  await put(join(mirror('aero-agg'), 'routines', 'nightly.md'), DAILY)
  await put(
    join(mirror('aero-agg'), 'routines', 'forged.md'),
    '---\nschedule: daily 01:00\nloops: forge\n---\nx'
  )
  await put(join(mirror('aero-agg'), 'routines', 'manual.md'), 'No header, no schedule.')
  await put(join(mirror('aero-agg'), 'agents', 'designer.md'), DESIGNER)
  await put(join(mirror('aero-child'), 'routines', 'nightly.md'), DAILY.replace('03:30', '04:00'))
  await put(join('private-stores', 'aero-secret', 'routines', 'hidden.md'), DAILY)
  await put(join('private-stores', 'aero-secret', 'agents', 'ghost.md'), DESIGNER)
  const project = (id: string, sourceId: string, folder: string, externalStore = false) => ({
    id,
    sourceId,
    name: sourceId,
    externalStore,
    repoId: id,
    folder
  })
  await put(
    'aero-migration-receipt.json',
    JSON.stringify({
      schema: 1,
      status: 'staged',
      createdAt: '2026-01-01T00:00:00.000Z',
      projects: [
        project('aero-agg', 'agg', agg),
        project('aero-child', 'child', child),
        project('aero-secret', 'secret', agg, true)
      ]
    })
  )
  await put(
    'orca-data.json',
    JSON.stringify({
      schemaVersion: 1,
      repos: [
        {
          id: 'aero-agg',
          path: agg,
          displayName: 'agg',
          kind: 'folder',
          badgeColor: '',
          addedAt: 1
        },
        {
          id: 'aero-child',
          path: child,
          displayName: 'child',
          kind: 'folder',
          badgeColor: '',
          addedAt: 1
        }
      ],
      settings: { telemetry: { optedIn: false } }
    })
  )
  const options = {
    stage,
    profile,
    dryRun: false,
    refusedProfiles: [join(root, 'data', 'orca')],
    isProfileRunning: async () => false
  }
  return { root, stage, profile, agg, child, options }
}

it('plans disabled automations and bots from the stage, per repository, and keeps confidential ones out', async () => {
  const { root, stage, profile, agg, options } = await fixture()
  const stageBefore = await readFile(join(stage, 'orca-data.json'), 'utf8')
  const report = await applyAeroImport(options)
  expect(report.automations.map((entry) => entry.name)).toEqual(['nightly', 'nightly (child)'])
  expect(report.automations.every((entry) => entry.enabled === false)).toBe(true)
  expect(report.bots).toEqual([{ name: 'agg/designer', project: 'agg' }])
  const secret = report.definitions.find((entry) => entry.sourceId === 'secret')
  expect(secret?.routines[0]).toMatchObject({ status: 'skipped' })
  expect(secret?.agents[0]).toMatchObject({ status: 'skipped' })
  const aggReport = report.definitions.find((entry) => entry.sourceId === 'agg')
  expect(aggReport?.routines.map((entry) => [entry.name, entry.status, entry.reason])).toEqual([
    ['forged', 'skipped', 'loops not ported yet (2.10)'],
    ['manual', 'skipped', expect.stringContaining('manual-only')],
    ['nightly', 'import', undefined]
  ])

  const plan = JSON.parse(await readFile(join(profile, DEFINITIONS_PLAN_FILE), 'utf8'))
  expect(plan.automations[0]).toMatchObject({
    name: 'nightly',
    repoId: 'aero-agg',
    repoPath: agg,
    schedule: 'FREQ=DAILY;BYHOUR=3;BYMINUTE=30',
    prompt: 'Review the network.\n\nContext slugs: arch',
    extraAgentArgs: '--model claude-sonnet-5-5'
  })
  expect(plan.bots).toMatchObject([
    { name: 'agg/designer', soul: 'You are the designer.', launch: { model: 'claude-opus-5-5' } }
  ])
  expect(JSON.stringify(plan)).not.toContain('hidden')
  expect(JSON.stringify(plan)).not.toContain('ghost')
  // The state file is untouched: records are made by the app, through its own stores, on first open.
  expect(JSON.parse(await readFile(join(profile, 'orca-data.json'), 'utf8'))).not.toHaveProperty(
    'automations'
  )
  expect(await readFile(join(stage, 'orca-data.json'), 'utf8')).toBe(stageBefore)
  expect(await readdir(join(root, 'data'))).toEqual(['aero-orca'])
})

it('plans the same on a dry run and writes nothing', async () => {
  const { profile, options } = await fixture()
  const report = await applyAeroImport({ ...options, dryRun: true })
  expect(report.automations).toHaveLength(2)
  expect(report.bots).toHaveLength(1)
  expect(await stat(profile).catch(() => null)).toBeNull()
})

it('leaves no plan when the stage holds nothing to import', async () => {
  const { stage, profile, options } = await fixture()
  await rm(join(stage, 'projects'), { recursive: true })
  await rm(join(stage, 'private-stores'), { recursive: true })
  await applyAeroImport(options)
  expect(await stat(join(profile, DEFINITIONS_PLAN_FILE)).catch(() => null)).toBeNull()
})
