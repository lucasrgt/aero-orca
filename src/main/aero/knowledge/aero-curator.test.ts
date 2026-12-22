import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureAeroAutonomyRuntime } from '../autonomy/aero-autonomy-runtime'
import { mutateAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import type * as CuratorModel from './aero-curator-model'
import type { AeroUsageService } from '../autonomy/aero-claude-binding'
import {
  curateAeroChatTurn,
  decideAeroCuratorProposal,
  readAeroCuratorState,
  switchAeroCurator
} from './aero-curator'
import { createAeroKnowledge } from './aero-knowledge-panel'

const model = vi.hoisted(() => ({ answer: '', runs: 0 }))
// The paid call and the chat journal are the only stand-ins; notes, controls and files are real.
vi.mock('./aero-curator-model', async (original) => ({
  ...(await original<typeof CuratorModel>()),
  runAeroCuratorModel: async () => {
    model.runs += 1
    return model.answer
  }
}))
vi.mock('./aero-curator-chats', () => ({
  latestAeroCuratorChat: () => 'chat',
  readAeroCuratorExchange: async () => ({
    user: 'The gateway timeout is sixty seconds now.',
    answer: 'Updated the setting.'
  })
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

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'aero-curator-')))
  data = await realpath(await mkdtemp(join(tmpdir(), 'aero-curator-data-')))
  await mkdir(items(), { recursive: true })
  configureAeroAutonomyRuntime({ dataDirectory: data, rateLimits: unusedUsage })
  model.runs = 0
  model.answer = '{"ops":[]}'
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(data, { recursive: true, force: true })
})

describe('the knowledge curator', () => {
  it('spends nothing until the owner turns it on, grants the project and leaves Stop off', async () => {
    await turn()
    expect(model.runs).toBe(0)

    await switchAeroCurator({ path: root, enabled: true }, allow)
    await turn()
    expect(model.runs).toBe(0)
    expect((await state()).last?.outcome).toBe('no-grant')

    await grant()
    await turn()
    expect(model.runs).toBe(1)

    await mutateAeroAutonomyControl(data, '', { action: 'stop', engaged: true, note: '' })
    await turn()
    expect(model.runs).toBe(1)
    expect((await state()).last?.outcome).toBe('stopped')
  })

  it('writes a note only when its proposal is accepted, and refuses one that is out of date', async () => {
    const { id } = await createAeroKnowledge({ path: root, draft }, allow)
    await switchAeroCurator({ path: root, enabled: true }, allow)
    await grant()
    const before = await notes()
    model.answer = `Here you go: {"ops":[
      {"op":"update","id":"${id.slice(0, 8)}","type":"fact","title":"Gateway timeout","body":"Sixty seconds.","tags":["gateway"],"provenance":"dito"},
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
    const changed = (await readFile(path, 'utf8')).replace(
      /^updated: .*$/m,
      'updated: 2031-01-01T00:00:00+00:00'
    )
    await writeFile(path, changed)
    await expect(
      decideAeroCuratorProposal({ path: root, id: again.id, accept: true }, allow)
    ).rejects.toThrow('changed since it was read')
    expect(await notes()).toEqual([changed])
    expect((await state()).cards).toHaveLength(1)
  })
})
