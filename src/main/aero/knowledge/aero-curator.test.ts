import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureAeroAutonomyRuntime } from '../autonomy/aero-autonomy-runtime'
import { readAeroArming } from '../autopilot/aero-autonomy-arming'
import { mutateAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import type * as CuratorModel from './aero-curator-model'
import type { AeroUsageService } from '../autonomy/aero-claude-binding'
import {
  curateAeroChatTurn,
  decideAeroCuratorProposal,
  readAeroCuratorState,
  switchAeroCurator
} from './aero-curator'
import {
  addAeroCuratorProposals,
  forgetGoneAeroCuratorRoots,
  readAeroCurator
} from './aero-curator-store'
import { createAeroKnowledge } from './aero-knowledge-panel'

const model = vi.hoisted(() => ({
  answer: '',
  runs: 0,
  prompt: '',
  whileRunning: async () => {}
}))
const chat = vi.hoisted(() => ({ user: '', answer: '' }))
// The paid call and the chat journal are the only stand-ins; notes, controls and files are real.
vi.mock('./aero-curator-model', async (original) => ({
  ...(await original<typeof CuratorModel>()),
  runAeroCuratorModel: async ({ prompt, signal }: { prompt: string; signal: AbortSignal }) => {
    model.runs += 1
    model.prompt = prompt
    await model.whileRunning()
    signal.throwIfAborted()
    return model.answer
  }
}))
vi.mock('./aero-curator-chats', () => ({
  latestAeroCuratorChat: () => 'chat',
  readAeroCuratorExchange: async () => ({ ...chat })
}))

const unused = () => {
  throw new Error('The curator read usage outside its model run')
}
const unusedUsage: AeroUsageService = {
  getState: unused,
  onStateChange: unused,
  requestUsageReading: unused,
  usageReadingAccount: unused
}

let root: string
let data: string
const allow = async (path: string) => path
const draft = {
  cell: 'billing',
  type: 'fact',
  title: 'Gateway timeout',
  body: 'Thirty seconds.',
  tags: ['constituicao'],
  provenance: 'dito',
  evidence: 'settings.ts',
  decay: 'seasonal'
}
const items = () => join(root, '.aerofortress', 'items')
const notes = async () => {
  const files = (await readdir(items(), { recursive: true })).filter((file) => file.endsWith('.md'))
  return Promise.all(files.sort().map((file) => readFile(join(items(), file), 'utf8')))
}
const state = () => readAeroCuratorState({ path: root }, allow)
const turn = () => curateAeroChatTurn(root, 'chat', allow)
const grant = () =>
  mutateAeroAutonomyControl(data, root, { action: 'grant', level: 'suggest', note: '' })
const budget = () => mutateAeroAutonomyControl(data, '', { action: 'budget', pct: 50, note: '' })
const watch = async () => {
  await switchAeroCurator({ path: root, enabled: true }, allow)
  await grant()
  await budget()
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'aero-curator-')))
  data = await realpath(await mkdtemp(join(tmpdir(), 'aero-curator-data-')))
  await mkdir(items(), { recursive: true })
  configureAeroAutonomyRuntime({ dataDirectory: data, rateLimits: unusedUsage })
  model.runs = 0
  model.answer = '{"ops":[]}'
  model.whileRunning = async () => {}
  chat.user = 'The gateway timeout is sixty seconds now.'
  chat.answer = 'Updated the setting.'
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(data, { recursive: true, force: true })
})

describe('the knowledge curator', () => {
  it('spends nothing until the owner turns it on, grants the project, sets a budget and leaves Stop off', async () => {
    await turn()
    expect(model.runs).toBe(0)

    await switchAeroCurator({ path: root, enabled: true }, allow)
    await turn()
    expect(model.runs).toBe(0)
    expect((await state()).last?.outcome).toBe('no-grant')

    await grant()
    await turn()
    expect(model.runs).toBe(0)
    expect((await state()).last?.outcome).toBe('usage')

    await budget()
    await turn()
    expect(model.runs).toBe(1)

    await mutateAeroAutonomyControl(data, '', { action: 'stop', engaged: true, note: '' })
    await turn()
    expect(model.runs).toBe(1)
    expect((await state()).last?.outcome).toBe('stopped')
  })

  it('writes a note only when its proposal is accepted, and refuses one that is out of date', async () => {
    const { id } = await createAeroKnowledge({ path: root, draft }, allow)
    await watch()
    const before = await notes()
    model.answer = `Here you go: {"ops":[
      {"op":"update","id":"${id.slice(0, 8)}","type":"fact","title":"Gateway timeout","body":"Sixty seconds.","tags":["gateway"],"evidence":"","provenance":"dito"},
      {"op":"validate","id":"unknown1"},
      {"op":"create","slug":"billing","type":"rule","title":"Retry once","body":"Never twice.","provenance":"dito","tags":["constituicao"]}
    ]}`
    await turn()
    expect(await notes()).toEqual(before)

    const { cards } = await state()
    expect(cards.map((card) => card.change.op)).toEqual(['update', 'create'])
    await decideAeroCuratorProposal({ path: root, id: cards[0].id, accept: true }, allow)
    const [updated] = await notes()
    expect(updated).toContain('Sixty seconds.')
    expect(updated).toContain('slug: billing')
    expect(updated).toContain('decay: seasonal')
    expect(updated).toContain('evidence: settings.ts')
    expect(updated).toContain('tags: constituicao, gateway')

    const after = await decideAeroCuratorProposal(
      { path: root, id: cards[1].id, accept: false },
      allow
    )
    expect(after.cards).toEqual([])
    expect(await notes()).toHaveLength(1)
    // A new note the owner turned down is not proposed again; the update is, from the newer version.
    await turn()
    const [again] = (await state()).cards
    expect((await state()).cards).toHaveLength(1)

    const [file] = await readdir(join(items(), 'billing'))
    const path = join(items(), 'billing', file)
    const changed = (await readFile(path, 'utf8')).replace('Sixty', 'Ninety')
    await writeFile(path, changed)
    await expect(
      decideAeroCuratorProposal({ path: root, id: again.id, accept: true }, allow)
    ).rejects.toThrow('changed since it was read')
    expect(await notes()).toEqual([changed])
    expect((await state()).cards).toHaveLength(1)
  })
  it('keeps tags and evidence the answer leaves empty, and never rewrites a note it saw in part', async () => {
    const whole = await createAeroKnowledge({ path: root, draft }, allow)
    const long = await createAeroKnowledge(
      { path: root, draft: { ...draft, title: 'Gateway history', body: 'gateway '.repeat(1000) } },
      allow
    )
    await watch()
    model.answer = JSON.stringify({
      ops: [whole.id, long.id].map((id) => ({
        op: 'update',
        id: id.slice(0, 8),
        type: 'fact',
        title: 'Gateway timeout',
        body: 'Sixty seconds.',
        tags: [],
        evidence: '',
        provenance: 'dito'
      }))
    })
    await turn()
    const { cards } = await state()
    expect(cards.map(({ change }) => change)).toMatchObject([
      { id: whole.id, draft: { tags: ['constituicao'], evidence: 'settings.ts' } }
    ])
  })

  it('ends a look that is under way when the owner turns the curator off', async () => {
    await watch()
    model.answer =
      '{"ops":[{"op":"create","slug":"billing","type":"rule","title":"Retry once","body":"Never twice.","provenance":"dito"}]}'
    model.whileRunning = async () => {
      await switchAeroCurator({ path: root, enabled: false }, allow)
    }
    await turn()
    expect(await state()).toMatchObject({ enabled: false, cards: [], last: { outcome: 'off' } })
  })

  it('neither sends nor keeps a secret from the chat', async () => {
    const secret = `ghp_${'a1B2'.repeat(9)}`
    chat.user = `Use ${secret} for the deploy from now on, every time.`
    chat.answer = `Saved ${secret} in the settings.`
    await watch()
    model.answer = JSON.stringify({
      ops: [
        {
          op: 'create',
          slug: 'deploy',
          type: 'fact',
          title: `Deploy ${secret}`,
          body: `It is ${secret}.`,
          tags: [secret],
          evidence: secret,
          provenance: 'dito'
        }
      ]
    })
    await turn()
    expect(model.prompt).toContain('for the deploy from now on')
    expect(model.prompt).not.toContain(secret)
    expect(await readFile(join(data, 'aero-autonomy', 'curator.json'), 'utf8')).not.toContain(
      secret
    )
    expect((await state()).cards).toHaveLength(1)
  })

  it('adds an accepted note once, even when the proposal could not be cleared', async () => {
    await watch()
    model.answer =
      '{"ops":[{"op":"create","slug":"billing","type":"rule","title":"Retry once","body":"Never twice.","provenance":"dito"}]}'
    await turn()
    const file = join(data, 'aero-autonomy', 'curator.json')
    const waiting = await readFile(file, 'utf8')
    const { cards } = await state()
    const accept = () =>
      decideAeroCuratorProposal({ path: root, id: cards[0].id, accept: true }, allow)
    await accept()
    await writeFile(file, waiting)
    await accept()
    expect(await notes()).toHaveLength(1)
  })

  it('never drops waiting proposals to make room for other folders', async () => {
    const proposal = (n: number) => ({
      id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      at: '2026-01-01T00:00:00.000Z',
      change: { op: 'link' as const, from: 'a', to: 'b', kind: 'references' as const }
    })
    for (let n = 0; n < 25; n += 1) {
      await addAeroCuratorProposals(data, `/folder-${n}`, [proposal(n)])
    }
    const file = await readAeroCurator(data)
    expect(file.roots.map(([, { proposals }]) => proposals.length)).toEqual(Array(25).fill(1))
  })
  it('is switched on only here or by the review after a start, never by a file', async () => {
    await switchAeroCurator({ path: root, enabled: false }, allow)
    await grant()
    await budget()
    const forged = JSON.stringify({
      version: 1,
      enabled: { [process.platform === 'win32' ? root.toLowerCase() : root]: true }
    })
    await writeFile(join(data, 'aero-autonomy', 'curator-switch.json'), forged)
    await turn()
    expect(model.runs).toBe(0)
    expect((await state()).enabled).toBe(false)
    // The same file found by an app start, on a profile with nothing else to resume.
    const other = join(data, 'other')
    await mkdir(join(other, 'aero-autonomy'), { recursive: true })
    await writeFile(join(other, 'aero-autonomy', 'curator-switch.json'), forged)
    expect(await readAeroArming(other)).toMatchObject({
      waiting: true,
      projects: [{ level: 'off', curator: true }]
    })
  })
  it('forgets what waits in a deleted worktree only', async () => {
    const roots = {
      deleted: join(root, 'deleted', 'notes'),
      unmounted: join(root, 'unmounted', 'notes'),
      // Its branch has no such folder, but the worktree is still there.
      otherBranch: join(root, 'kept', 'notes'),
      withoutGit: join(root, 'plain')
    }
    for (const [n, folder] of Object.values(roots).entries()) {
      await mkdir(folder, { recursive: true })
      if (folder !== roots.withoutGit) {
        await writeFile(join(folder, '..', '.git'), 'gitdir: /repo/.git/worktrees/w')
      }
      await addAeroCuratorProposals(data, folder, [
        {
          id: `00000000-0000-4000-8000-00000000000${n}`,
          at: '2026-01-01T00:00:00.000Z',
          change: { op: 'link', from: 'a', to: 'b', kind: 'references' }
        }
      ])
    }
    const path = join(data, 'aero-autonomy', 'curator.json')
    const stored = JSON.parse(await readFile(path, 'utf8'))
    stored.roots[1][1].device = 'another volume'
    await writeFile(path, JSON.stringify(stored))
    await rm(join(root, 'deleted'), { recursive: true })
    await rm(join(root, 'unmounted'), { recursive: true })
    await rm(roots.otherBranch, { recursive: true })
    await rm(roots.withoutGit, { recursive: true })
    await forgetGoneAeroCuratorRoots(data)
    expect((await readAeroCurator(data)).roots.map(([folder]) => folder)).toEqual([
      roots.unmounted,
      roots.otherBranch,
      roots.withoutGit
    ])
  })
})
