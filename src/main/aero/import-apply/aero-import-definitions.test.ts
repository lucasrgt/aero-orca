import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseAeroAgent, parseAeroRoutine } from '../../../shared/aero/aero-prompt-definitions'
import { readAeroRepoDefinitions, type AeroRepoDefinitions } from './aero-import-definitions'
import { planAeroDefinitions, reportAeroRepoDefinitions } from './aero-import-definitions-plan'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const routine = (stem: string, header: string, body = 'Do the work.') =>
  parseAeroRoutine(`---\n${header}\n---\n${body}`, stem)

function repo(sourceId: string, rest: Partial<AeroRepoDefinitions> = {}): AeroRepoDefinitions {
  return {
    sourceId,
    name: sourceId,
    folder: `C:/src/${sourceId}`,
    base: `C:/stage/${sourceId}`,
    confidential: false,
    routines: [],
    loops: [],
    agents: [],
    issues: [],
    ...rest
  }
}
const project = (sourceId: string, repoId = `repo-${sourceId}`) => ({
  sourceId,
  repoId,
  path: `C:/src/${sourceId}`,
  repoPath: `C:/src/${sourceId}`,
  name: sourceId
})

describe('reading definitions', () => {
  it('parses the way Aero does: CRLF, no frontmatter, repeated keys, stray lines, other extensions', async () => {
    const base = await mkdtemp(join(tmpdir(), 'aero-defs-'))
    roots.push(base)
    await mkdir(join(base, 'routines'))
    await mkdir(join(base, 'loops'))
    await mkdir(join(base, 'agents'))
    const write = (path: string, text: string) => writeFile(join(base, path), text)
    await write(
      'routines/Crlf.md',
      '---\r\nschedule: daily 08:00\r\nmodel: sonnet\r\nno colon here\r\nmodel: claude-opus-5-5\r\n---\r\nBody line\r\n'
    )
    await write('routines/bare.md', 'Just a prompt, no header.\n')
    await write('routines/open.md', '---\nschedule: daily 08:00\nnever closed\n')
    await write('routines/notes.txt', 'ignored')
    await write('loops/forge.md', '---\nmax: 3\n---\nGoal')
    await write(
      'agents/Designer.md',
      '---\nmodel: claude-opus-5-5\nslugs: [ui], design\n---\nPersona.'
    )
    const defs = await readAeroRepoDefinitions({
      sourceId: 'x',
      name: 'x',
      folder: null,
      base,
      confidential: false
    })
    expect(defs.routines.map((entry) => entry.name)).toEqual(['bare', 'crlf', 'open'])
    const [bare, crlf, open] = defs.routines
    expect(crlf).toMatchObject({
      model: 'claude-opus-5-5',
      schedule: 'daily 08:00',
      mission: 'Body line'
    })
    expect(bare).toMatchObject({ schedule: '', mission: 'Just a prompt, no header.' })
    // An unclosed header is not a header: the whole file is the prompt, as in Aero.
    expect(open.schedule).toBe('')
    expect(open.mission).toContain('never closed')
    expect(defs.loops).toEqual(['forge'])
    expect(defs.agents[0]).toMatchObject({ name: 'designer', slugs: ['[ui]', 'design'] })
  })

  it('reads nothing from a missing folder', async () => {
    const defs = await readAeroRepoDefinitions({
      sourceId: 'x',
      name: 'x',
      folder: null,
      base: join(tmpdir(), 'aero-defs-does-not-exist'),
      confidential: false
    })
    expect(defs).toMatchObject({ routines: [], loops: [], agents: [] })
  })
})

describe('reporting and planning', () => {
  it('skips loops, manual-only, unsupported and empty routines with a reason each', () => {
    const report = reportAeroRepoDefinitions(
      repo('a', {
        loops: ['forge'],
        routines: [
          routine('ok', 'schedule: daily 08:00'),
          routine('forged', 'schedule: daily 03:00\nloops: forge'),
          routine('manual', 'description: only by hand'),
          routine('weird', 'schedule: every full moon'),
          routine('stride', 'schedule: every 5h'),
          routine('blank', 'schedule: daily 08:00', '')
        ]
      })
    )
    const by = Object.fromEntries(report.routines.map((entry) => [entry.name, entry]))
    expect(by.ok.status).toBe('import')
    expect(by.forged).toMatchObject({ status: 'skipped', reason: 'loops not ported yet (2.10)' })
    expect(by.manual.reason).toContain('manual-only')
    expect(by.weird.reason).toContain('Unsupported schedule')
    expect(by.stride.reason).toContain('divide a day')
    expect(by.blank.reason).toContain('no prompt')
    expect(report.loops).toEqual([
      { name: 'forge', status: 'skipped', reason: 'loops not ported yet (2.10)' }
    ])
  })

  it('notes what is not mapped and keeps the model only when Orca accepts it', () => {
    const plan = planAeroDefinitions(
      [
        repo('a', {
          routines: [
            routine(
              'full',
              'schedule: weekly seg 09:00\nmodel: claude-opus-5-5\nslugs: [arch], specs\nskills: audit\nagents: luthier',
              'Mission text.'
            ),
            routine('odd', 'schedule: daily 08:00\nmodel: claude not a model!')
          ]
        })
      ],
      [project('a')]
    )
    expect(plan.automations).toHaveLength(2)
    const [full, odd] = plan.automations
    expect(full).toMatchObject({
      schedule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0',
      extraAgentArgs: '--model claude-opus-5-5',
      prompt: 'Mission text.\n\nContext slugs: arch, specs'
    })
    expect(odd.extraAgentArgs).toBeUndefined()
    const notes = Object.fromEntries(
      plan.report[0].routines.map((entry) => [entry.name, entry.notes])
    )
    expect(notes.full).toEqual(['skills not mapped: audit', 'agents not mapped: luthier'])
    expect(notes.odd?.[0]).toContain('default model')
  })

  it('maps GPT and Codex models to the Codex agent and skips every other provider', () => {
    const plan = planAeroDefinitions(
      [
        repo('a', {
          routines: [
            routine('plain', 'schedule: daily 08:00'),
            routine('gpt', 'schedule: daily 08:00\nmodel: gpt-5.5'),
            routine('codex', 'schedule: daily 08:00\nmodel: o3-codex'),
            routine('gemini', 'schedule: daily 08:00\nmodel: gemini-3-pro'),
            routine('kimi', 'schedule: daily 08:00\nmodel: kimi-k2')
          ],
          agents: [
            parseAeroAgent('---\nmodel: gpt-5.5\n---\nPersona.', 'coder'),
            parseAeroAgent('---\nmodel: gemini-3-pro\n---\nPersona.', 'scout'),
            parseAeroAgent('Persona.', 'plain')
          ]
        })
      ],
      [project('a')]
    )
    expect(
      plan.automations.map(({ name, agent, extraAgentArgs }) => [name, agent, extraAgentArgs])
    ).toEqual([
      ['plain', 'claude', undefined],
      ['gpt', 'codex', '--model gpt-5.5'],
      ['codex', 'codex', '--model o3-codex']
    ])
    expect(plan.bots.map(({ name, agent }) => [name, agent])).toEqual([
      ['a/coder', 'codex'],
      ['a/plain', 'claude']
    ])
    const reasons = Object.fromEntries(
      [...plan.report[0].routines, ...plan.report[0].agents].map((entry) => [
        entry.name,
        entry.reason
      ])
    )
    expect(reasons.gemini).toBe('provider not supported in Orca yet: model "gemini-3-pro"')
    expect(reasons.kimi).toContain('provider not supported in Orca yet')
    expect(reasons.scout).toContain('provider not supported in Orca yet')
  })

  it('keeps a numbered name unique when the qualified name is as long as the limit', () => {
    const long = 'r'.repeat(300)
    const plan = planAeroDefinitions(
      [
        repo('a', { routines: [routine(long, 'schedule: daily 08:00')] }),
        repo('b', { routines: [routine(long, 'schedule: daily 08:00')] }),
        repo('c', { routines: [routine(long, 'schedule: daily 08:00')] })
      ],
      [project('a'), project('b'), project('c')]
    )
    const names = plan.automations.map((entry) => entry.name)
    expect(names).toHaveLength(3)
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(3)
    expect(names.every((name) => name.length <= 256)).toBe(true)
    expect([names[1].endsWith(' 2'), names[2].endsWith(' 3')]).toEqual([true, true])
  })

  it('keeps each definition on its own repository and never copies a child into another', () => {
    const plan = planAeroDefinitions(
      [
        repo('aggregate', { routines: [routine('weekly', 'schedule: daily 08:00')] }),
        repo('child', { routines: [routine('weekly', 'schedule: daily 09:00')] }),
        repo('quiet')
      ],
      [project('aggregate'), project('child'), project('quiet')]
    )
    expect(plan.automations.map(({ name, repoId }) => [name, repoId])).toEqual([
      ['weekly', 'repo-aggregate'],
      ['weekly (child)', 'repo-child']
    ])
    expect(plan.report.map((entry) => [entry.sourceId, entry.routines.length])).toEqual([
      ['aggregate', 1],
      ['child', 1],
      ['quiet', 0]
    ])
  })

  it('reports confidential repositories and never plans them', () => {
    const plan = planAeroDefinitions(
      [
        repo('secret', {
          confidential: true,
          loops: ['l'],
          routines: [routine('r', 'schedule: daily 08:00')],
          agents: [parseAeroAgent('Persona', 'a')]
        })
      ],
      [project('secret')]
    )
    expect(plan.automations).toEqual([])
    expect(plan.bots).toEqual([])
    const [report] = plan.report
    expect([...report.routines, ...report.loops, ...report.agents].map((e) => e.status)).toEqual([
      'skipped',
      'skipped',
      'skipped'
    ])
    expect(report.routines[0].reason).toContain('Confidential')
  })

  it('names specialists <project>/<agent> within the 64 character limit, never twice', () => {
    const long = 'a'.repeat(80)
    const plan = planAeroDefinitions(
      [
        repo('one', { agents: [parseAeroAgent('P', 'designer')] }),
        repo('One', {
          name: 'One',
          folder: 'C:/src/elsewhere',
          agents: [parseAeroAgent('P', 'designer')]
        }),
        repo(long, { agents: [parseAeroAgent('P', 'luthier')] })
      ],
      [project('one'), project('One'), project(long)]
    )
    const names = plan.bots.map((bot) => bot.name)
    expect(names[0]).toBe('one/designer')
    expect(names[1].toLowerCase()).not.toBe('one/designer')
    expect(names[2]).toHaveLength(64)
    expect(names[2].endsWith('/luthier')).toBe(true)
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(3)
    expect(plan.bots[0]).toMatchObject({ project: 'one', soul: 'P' })
  })

  it('reads a folder two workspaces share once, and skips a repository outside the import', () => {
    const twin = { routines: [routine('r', 'schedule: daily 08:00')], folder: 'C:/src/shared' }
    const plan = planAeroDefinitions(
      [repo('a', twin), repo('b', twin), repo('lost', { routines: twin.routines })],
      [project('a'), project('b')]
    )
    expect(plan.automations).toHaveLength(1)
    expect(plan.report[1].routines[0].reason).toContain('Same folder as workspace a')
    expect(plan.report[2].routines[0].reason).toContain('not part of the import')
  })
})
