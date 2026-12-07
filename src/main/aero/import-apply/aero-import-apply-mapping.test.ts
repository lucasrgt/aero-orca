import { expect, it } from 'vitest'
import { mapAeroAutonomyGrants, mapAeroUiLanguage } from './aero-import-apply-mapping'

// `mono` and `web` run in one git project but in different folders; `a` and `b` share a folder.
const projects = [
  { sourceId: 'mono', repoId: 'r1', path: 'C:/src/mono' },
  { sourceId: 'web', repoId: 'r1', path: 'C:/src/mono/apps/web' },
  { sourceId: 'a', repoId: 'r2', path: 'C:/src/shared' },
  { sourceId: 'b', repoId: 'r2', path: 'C:/src/shared' },
  { sourceId: 'solo', repoId: 'r3', path: 'C:/src/solo' }
]
const grants = (repos: Record<string, unknown>) =>
  Object.fromEntries(
    mapAeroAutonomyGrants(JSON.stringify({ repos }), projects).map((plan) => [plan.sourceId, plan])
  )

it('maps Aero language tags to Orca languages and leaves unknown ones on the default', () => {
  const file = (language: string) => JSON.stringify({ language })
  expect(mapAeroUiLanguage(file('pt-BR'))).toEqual({ source: 'pt-BR', applied: 'pt' })
  expect(mapAeroUiLanguage(file('en'))).toEqual({ source: 'en', applied: 'en' })
  expect(mapAeroUiLanguage(file('zh-TW')).applied).toBeNull()
  expect(mapAeroUiLanguage(file('xx')).applied).toBeNull()
  expect(mapAeroUiLanguage('not json')).toEqual({ source: null, applied: null })
  expect(mapAeroUiLanguage(null).applied).toBeNull()
})

it('keys grants by each workspace folder, so mono and web keep their own levels', () => {
  const plans = grants({ mono: 'merge', web: 'off', solo: 'deploy' })
  expect(plans.mono).toMatchObject({ status: 'grant', level: 'merge', repo: 'C:/src/mono' })
  expect(plans.web).toMatchObject({ status: 'skipped', reason: 'Off is the default' })
  expect(plans.solo).toMatchObject({ status: 'grant', level: 'deploy' })
  const both = grants({ mono: 'suggest', web: 'pr' })
  expect(both.web).toMatchObject({ status: 'grant', level: 'pr', repo: 'C:/src/mono/apps/web' })
  expect(both.mono).toMatchObject({ status: 'grant', level: 'suggest' })
})

it('never grants a shared folder more than every workspace on it had', () => {
  expect(grants({ a: 'merge', b: 'suggest' })).toMatchObject({
    a: { status: 'skipped' },
    b: { status: 'grant', level: 'suggest' }
  })
  // A missing or off entry on any workspace of the folder wins.
  expect(grants({ a: 'merge' }).a).toMatchObject({ status: 'skipped' })
  expect(grants({ a: 'merge', b: 'off' }).a).toMatchObject({ status: 'skipped' })
})

it('skips unknown workspaces and levels, and tolerates a broken file', () => {
  const plans = grants({ ghost: 'pr', solo: 'root' })
  expect(plans.ghost).toMatchObject({ status: 'skipped', reason: 'Not an imported project' })
  expect(plans.solo).toMatchObject({ status: 'skipped', reason: 'Unknown autonomy level' })
  expect(mapAeroAutonomyGrants('{', projects)).toEqual([])
  expect(mapAeroAutonomyGrants(null, projects)).toEqual([])
})

it('caps an approval repository at pr and never raises a grant', () => {
  const text = JSON.stringify({ repos: { mono: 'merge', solo: 'suggest', web: 'deploy' } })
  const plans = Object.fromEntries(
    mapAeroAutonomyGrants(text, projects, new Set(['mono', 'solo'])).map((plan) => [
      plan.sourceId,
      plan
    ])
  )
  expect(plans.mono).toMatchObject({ status: 'grant', level: 'pr' })
  expect(plans.mono.reason).toContain('capped at pr')
  expect(plans.solo).toMatchObject({ level: 'suggest' })
  expect(plans.solo.reason).toBeUndefined()
  expect(plans.web).toMatchObject({ level: 'deploy' })
})
