import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aeroAutonomyRepoKey } from '../../main/aero/autonomy/aero-autonomy-store'
import {
  defaultAeroAutonomyControl,
  type AeroAutonomyLevel
} from '../../shared/aero/aero-autonomy-control'
import { createAeroKanbanTools, type AeroKanbanTools } from './aero-kanban-tools'

type Card = {
  id: string
  title: string
  priority: string
  blocked_by: string[]
  blocks: string[]
  split_from?: string
  readiness?: { verdict: string; split_into?: string[] }
}

// The judge leaves a mark for every time it is asked, so a refusal can prove no credit was spent.
const JUDGE = `
const { appendFileSync } = require('node:fs')
process.stdin.resume()
process.stdin.on('end', () => {
  appendFileSync(process.argv[2], 'asked\\n')
  process.stdout.write(JSON.stringify({
    checks: [true, true, false, true, true, true, true, true],
    spec: { story: '', acceptance: [] },
    assumptions: [],
    questions: [],
    split: [{ title: 'Write CSV', desc: 'First' }, { title: 'Write JSON', desc: 'Second' }],
    risk: 'low',
    estimate_min: 200
  }))
})
`
const savedConfig = process.env.NYA_CONFIG
let root: string
let profile: string
let asked: string
let tools: AeroKanbanTools

async function call(name: string, args: Record<string, unknown>): Promise<{ cards: Card[] }> {
  return { cards: JSON.parse(await tools.call(name, args)).card }
}

async function control(level: AeroAutonomyLevel, engaged = false): Promise<void> {
  const state = defaultAeroAutonomyControl()
  state.grants[aeroAutonomyRepoKey(root)] = level
  state.stop.engaged = engaged
  await mkdir(join(profile, 'aero-autonomy'), { recursive: true })
  await writeFile(join(profile, 'aero-autonomy', 'control.json'), JSON.stringify(state), 'utf8')
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'aero-card-work-')))
  profile = await realpath(await mkdtemp(join(tmpdir(), 'aero-card-work-profile-')))
  asked = join(profile, 'asked.txt')
  await mkdir(join(root, '.aerofortress'))
  await writeFile(asked, '', 'utf8')
  await writeFile(join(profile, 'judge.cjs'), JUDGE, 'utf8')
  process.env.NYA_CONFIG = join(profile, 'nya.toml')
  const command = JSON.stringify([process.execPath, join(profile, 'judge.cjs'), asked])
  await writeFile(
    process.env.NYA_CONFIG,
    `schema = 1\njudge = "custom"\ncommand = ${command}\n`,
    'utf8'
  )
  tools = createAeroKanbanTools(root, { autonomyDirectory: () => profile })
})

afterEach(async () => {
  if (savedConfig === undefined) {
    delete process.env.NYA_CONFIG
  } else {
    process.env.NYA_CONFIG = savedConfig
  }
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
  await rm(profile, { recursive: true, force: true, maxRetries: 5 })
})

describe('a triage an agent asks for', () => {
  it('spends nothing and writes nothing without a grant or while the user stopped autonomy', async () => {
    const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
    const file = join(root, '.aerofortress', 'kanban', 'work.toml')
    const before = await readFile(file, 'utf8')
    const triage = () => tools.call('kanban_card_triage', { board: 'work', card: cards[0].id })
    await expect(triage()).rejects.toThrow(/no grant/)
    await control('off')
    await expect(triage()).rejects.toThrow(/no grant/)
    await control('merge', true)
    await expect(triage()).rejects.toThrow(/stopped all Aero autonomy/)
    await writeFile(join(profile, 'aero-autonomy', 'control.json'), '{ damaged', 'utf8')
    await expect(triage()).rejects.toThrow(/invalid/)
    expect(await readFile(asked, 'utf8')).toBe('')
    expect(await readFile(file, 'utf8')).toBe(before)
  })

  it('cuts a card that is too big once, and links its blocker on another board to every piece', async () => {
    const upstream = (await call('kanban_card_add', { board: 'infra', title: 'Schema' })).cards[0]
      .id
    const parent = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    await call('kanban_card_update', { board: 'work', card: parent, priority: 'high' })
    await call('kanban_card_link', { board: 'work', card: parent, blocked_by: `infra/${upstream}` })
    await control('suggest')
    const readiness = JSON.parse(
      await tools.call('kanban_card_triage', { board: 'work', card: parent })
    )
    const { cards } = await call('kanban_board', { board: 'work' })
    const pieces = cards.filter((card) => card.split_from === parent)
    expect(pieces.map((piece) => piece.title)).toEqual(['Write CSV', 'Write JSON'])
    expect(readiness).toMatchObject({
      verdict: 'split',
      split_into: pieces.map((piece) => piece.id)
    })
    for (const piece of pieces) {
      expect(piece).toMatchObject({ priority: 'high', blocked_by: [`infra/${upstream}`] })
    }
    expect((await call('kanban_board', { board: 'infra' })).cards[0].blocks).toEqual(
      [parent, ...pieces.map((piece) => piece.id)].map((id) => `work/${id}`)
    )
    await tools.call('kanban_card_triage', { board: 'work', card: parent })
    expect((await call('kanban_board', { board: 'work' })).cards).toHaveLength(3)
  })

  it('keeps the verdict when the cut itself cannot be written', async () => {
    const upstream = (await call('kanban_card_add', { board: 'infra', title: 'Schema' })).cards[0]
      .id
    const parent = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    await call('kanban_card_link', { board: 'work', card: parent, blocked_by: `infra/${upstream}` })
    const infra = join(root, '.aerofortress', 'kanban', 'infra.toml')
    // a hand-edited board is read but never rewritten
    const edited = `# kept by hand\n${await readFile(infra, 'utf8')}`
    await writeFile(infra, edited, 'utf8')
    await control('suggest')
    await tools.call('kanban_card_triage', { board: 'work', card: parent })
    const { cards } = await call('kanban_board', { board: 'work' })
    expect(cards).toHaveLength(1)
    expect(JSON.stringify(cards[0])).toContain('Too big for one run; not split now')
    expect(cards[0].readiness?.verdict).not.toBe('split')
    expect(await readFile(infra, 'utf8')).toBe(edited)
  })
})

describe('a file an agent attaches', () => {
  it('is copied byte for byte, and only from an existing local file', async () => {
    const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
    const card = cards[0].id
    const bytes = Buffer.from([0, 255, 13, 10, 26, 128])
    const source = join(profile, 'evidence.PNG')
    await writeFile(source, bytes)
    const attach = (src: string) => tools.call('kanban_card_attach', { board: 'work', card, src })
    const folder = join(root, '.aerofortress', 'kanban', 'attachments')
    for (const refused of [
      'evidence.PNG',
      profile,
      '//server/share/a.png',
      '\\\\server\\share\\a'
    ]) {
      await expect(attach(refused)).rejects.toThrow(/^src /)
    }
    await expect(
      tools.call('kanban_card_attach', { board: 'work', card: 'gone', src: source })
    ).rejects.toThrow(/not found/)
    await expect(readdir(folder)).rejects.toThrow(/ENOENT/)
    const board = JSON.parse(await attach(source))
    const [stored] = board.card[0].attachments
    expect(stored).toMatchObject({ name: 'evidence.PNG', kind: 'image' })
    expect(stored.path).toMatch(new RegExp(`^kanban/attachments/${card}/[0-9a-f-]{36}\\.png$`))
    const copied = await readFile(stored.abs)
    expect(copied).toHaveLength(bytes.length)
    expect(copied.equals(bytes)).toBe(true)
  })
})
