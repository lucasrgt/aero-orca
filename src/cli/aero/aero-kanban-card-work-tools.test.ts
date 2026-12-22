import { randomUUID } from 'node:crypto'
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aeroAutonomyRepoKey } from '../../main/aero/autonomy/aero-autonomy-store'
import {
  defaultAeroAutonomyControl,
  type AeroAutonomyControl,
  type AeroAutonomyLevel
} from '../../shared/aero/aero-autonomy-control'
import { takeAeroAgentTriage } from '../../main/aero/autonomy/aero-agent-triage-count'
import { readAeroClaudeUsage } from '../../main/aero/autonomy/aero-published-usage'
import type { AeroAgentCredit } from '../../shared/aero/aero-agent-credit'
import type { ProviderRateLimits } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import { withAeroKanbanTriageClaim } from './aero-knowledge-lock'
import { runAeroNyaGit } from './aero-nya-git'
import { askAeroAppCredit } from './aero-app-credit'
import type { AeroAppCredit } from './aero-kanban-triage-credit'
import { createAeroKanbanStore } from './aero-kanban-store'
import { runAeroKanbanTriage } from './aero-kanban-triage-run'
import { resolveAeroDataLocation } from '../../main/aero/data-store/aero-data-location'
import { readTables } from '../../shared/aero/aero-kanban-tables'
import { createAeroKanbanTools, type AeroKanbanTools } from './aero-kanban-tools'

type Card = {
  id: string
  title: string
  priority: string
  blocked_by: string[]
  blocks: string[]
  split_from?: string
  spec?: { assumptions?: string[] }
  readiness?: { verdict: string; split_into?: string[] }
}

const ANSWER = {
  checks: [true, true, false, true, true, true, true, true],
  spec: { story: '', acceptance: [] },
  assumptions: [],
  questions: [],
  split: [
    { title: 'Write CSV', desc: 'First' },
    { title: 'Write JSON', desc: 'Second' }
  ],
  risk: 'low',
  estimate_min: 200
}
const HOUR = 60 * 60_000
/** A Wednesday at noon: outside every credit window, so only an approved block opens one. */
const NOW = new Date(2026, 0, 14, 12).getTime()
const RESETS_AT = NOW + 48 * HOUR
const savedConfig = process.env.NYA_CONFIG
let root: string
let profile: string
let asked: number
let usage: AeroAgentCredit['usage']
let app: AeroAppCredit
let account: string
let whileJudging: () => Promise<void>
let tools: AeroKanbanTools

async function call(name: string, args: Record<string, unknown>): Promise<{ cards: Card[] }> {
  return { cards: JSON.parse(await tools.call(name, args)).card }
}

type Controls = { engaged?: boolean; weekly?: number | null; temporary?: number; block?: boolean }

/** The user's controls: a grant, a 50% budget and, unless `block` is false, an approved work block. */
async function control(level: AeroAutonomyLevel, given: Controls = {}): Promise<void> {
  const state = defaultAeroAutonomyControl()
  const weeklyPct = given.weekly === undefined ? 50 : given.weekly
  state.grants[aeroAutonomyRepoKey(root)] = level
  state.stop.engaged = given.engaged ?? false
  state.budget = {
    weeklyPct,
    temporary: given.temporary === undefined ? null : { pct: given.temporary, until: NOW + HOUR }
  }
  state.credit = {
    freePct: weeklyPct ?? 50,
    approvedUntil: given.block === false ? null : NOW + HOUR,
    approvedAccount: account,
    approvedReset: RESETS_AT,
    ownerActivity: given.block === false ? {} : { [account]: NOW - 1000 }
  }
  answerWith(state)
}

function answerWith(control: AeroAutonomyControl): void {
  app = async (_repo, charge) => ({
    armed: true,
    control,
    usage,
    ...(charge ? { charged: takeAeroAgentTriage(usage) } : {})
  })
}

/** The app's own check of a reading of the bound account. */
async function publishUsage(usedPercent: number, updatedAt = NOW): Promise<void> {
  const limits: ProviderRateLimits = {
    provider: 'claude',
    status: 'ok',
    error: null,
    updatedAt,
    session: null,
    weekly: { usedPercent, windowMinutes: 10_080, resetsAt: RESETS_AT, resetDescription: null },
    usageMetadata: { readingAccount: { accountId: account, runtime: 'host', wslDistro: null } }
  }
  const binding = { route: 'account', accountId: account, key: 'key', configDir: profile }
  usage = await readAeroClaudeUsage(async () => ({ binding, assertReading: () => {}, limits }), NOW)
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'aero-card-work-')))
  profile = await realpath(await mkdtemp(join(tmpdir(), 'aero-card-work-profile-')))
  asked = 0
  // nothing listens in this empty profile, as when the app is closed
  vi.stubEnv('ORCA_USER_DATA_PATH', profile)
  account = randomUUID()
  app = askAeroAppCredit
  whileJudging = async () => {}
  // the tests may run inside a chat of the app, which names its own folder
  vi.stubEnv('ORCA_CHAT_SCRATCH_DIR', undefined)
  await mkdir(join(root, '.aerofortress'))
  await publishUsage(10)
  tools = createAeroKanbanTools(root, {
    autonomyDirectory: () => profile,
    askApp: (...asked) => app(...asked),
    now: () => new Date(NOW),
    judge: async () => async () => {
      asked += 1
      await whileJudging()
      return JSON.stringify(ANSWER)
    }
  })
})

afterEach(async () => {
  vi.unstubAllEnvs()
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
    // the app is not running, so a forged control file and usage reading buy nothing
    const forged = defaultAeroAutonomyControl()
    forged.grants[aeroAutonomyRepoKey(root)] = 'merge'
    forged.budget.weeklyPct = 100
    await mkdir(join(profile, 'aero-autonomy'))
    await writeFile(join(profile, 'aero-autonomy', 'control.json'), JSON.stringify(forged), 'utf8')
    await writeFile(
      join(profile, 'aero-autonomy', 'usage.json'),
      JSON.stringify({ version: 1, ...usage }),
      'utf8'
    )
    await expect(triage()).rejects.toThrow(/did not confirm/)
    await control('off')
    await expect(triage()).rejects.toThrow(/no grant/)
    await control('merge', { engaged: true })
    await expect(triage()).rejects.toThrow(/stopped all Aero autonomy/)
    expect(asked).toBe(0)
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

  it('spends nothing past a ceiling, outside a credit window or on an unproven reading', async () => {
    const card = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    const triage = () => tools.call('kanban_card_triage', { board: 'work', card })
    await control('suggest', { weekly: null })
    await expect(triage()).rejects.toThrow(/no weekly autonomy budget/)
    await control('suggest', { block: false })
    await expect(triage()).rejects.toThrow(/waits for your own activity/)
    await control('suggest')
    await publishUsage(50)
    await expect(triage()).rejects.toThrow(/ceiling has been reached/)
    await publishUsage(20)
    await control('suggest', { temporary: 15 })
    await expect(triage()).rejects.toThrow(/ceiling has been reached/)
    await control('suggest')
    await publishUsage(20, NOW - HOUR)
    await expect(triage()).rejects.toThrow(/usage is stale/)
    expect(asked).toBe(0)
    await publishUsage(20)
    await control('suggest')
    await triage()
    expect(asked).toBe(1)
  })

  it('never spends on a reading that is out of range or dated in the future', async () => {
    const card = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    const triage = () => tools.call('kanban_card_triage', { board: 'work', card })
    await control('suggest')
    for (const usedPct of [-1, 100.5]) {
      await publishUsage(usedPct)
      await expect(triage()).rejects.toThrow(/cannot be verified/)
    }
    await publishUsage(20, NOW + 1)
    await expect(triage()).rejects.toThrow(/dated in the future/)
    expect(asked).toBe(0)
  })

  it('runs one at a time in a profile, whatever the card', async () => {
    for (const title of ['One', 'Two']) {
      await call('kanban_card_add', { board: 'work', title })
    }
    const { cards } = await call('kanban_board', { board: 'work' })
    const triage = (index: number) =>
      tools.call('kanban_card_triage', { board: 'work', card: cards[index].id })
    await control('suggest')
    whileJudging = async () => {
      whileJudging = async () => {}
      await expect(triage(1)).rejects.toThrow(/another triage an agent asked for is running/)
    }
    await triage(0)
    expect(asked).toBe(1)
    await triage(1)
    expect(asked).toBe(2)
  })

  it('takes three per published reading across processes, even when the verdict is cleared', async () => {
    const card = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    const retriage = async () => {
      await tools.call('kanban_card_update', { board: 'work', card, readiness: null })
      // a new set of tools is what another agent's process has
      const other = createAeroKanbanTools(root, {
        autonomyDirectory: () => profile,
        askApp: (...asked) => app(...asked),
        now: () => new Date(NOW),
        judge: async () => async () => {
          asked += 1
          return JSON.stringify({ ...ANSWER, split: [] })
        }
      })
      await other.call('kanban_card_triage', { board: 'work', card })
    }
    await control('suggest')
    await publishUsage(10, NOW - 1000)
    for (let count = 0; count < 3; count += 1) {
      await retriage()
    }
    await expect(retriage()).rejects.toThrow(/already triaged 3 cards/)
    expect(asked).toBe(3)
    await publishUsage(11)
    await retriage()
    expect(asked).toBe(4)
  })

  it('only pays a judge whose quota is the one that was measured', async () => {
    const card = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    await control('suggest')
    process.env.NYA_CONFIG = join(profile, 'nya.toml')
    await writeFile(process.env.NYA_CONFIG, 'schema = 1\njudge = "codex"\n', 'utf8')
    const own = createAeroKanbanTools(root, {
      autonomyDirectory: () => profile,
      askApp: (...asked) => app(...asked),
      now: () => new Date(NOW)
    })
    await expect(own.call('kanban_card_triage', { board: 'work', card })).rejects.toThrow(
      /built-in Claude judge/
    )
  })

  it('asks once while the verdict matches the text, and never while another process is asking', async () => {
    const card = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    const triage = () => tools.call('kanban_card_triage', { board: 'work', card })
    await control('suggest')
    await withAeroKanbanTriageClaim(root, { stem: 'work', id: card }, async () => {
      await expect(triage()).rejects.toThrow(/already running/)
    })
    expect(asked).toBe(0)
    const first = await triage()
    expect(await triage()).toBe(first)
    expect(asked).toBe(1)
    await call('kanban_card_update', { board: 'work', card, desc: 'Another text' })
    await triage()
    expect(asked).toBe(2)
  })

  it('records a split only as a suggestion when the user stops or lowers it meanwhile', async () => {
    for (const change of [
      () => control('merge', { engaged: true }),
      () => control('suggest'),
      () => control('off')
    ]) {
      const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
      const card = cards.at(-1)?.id
      await control('merge')
      whileJudging = change
      await tools.call('kanban_card_triage', { board: 'work', card })
      const after = (await call('kanban_board', { board: 'work' })).cards
      expect(after).toHaveLength(cards.length)
      expect(after.at(-1)?.spec?.assumptions).toEqual([
        'Too big for one run; worth splitting into: Write CSV; Write JSON.'
      ])
    }
    expect(asked).toBe(3)
  })

  it('never touches a card Autopilot is running, even when the run began during the triage', async () => {
    const card = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    await control('suggest')
    const store = createAeroKanbanStore(root)
    const setRun = async (state: string) => {
      await store.transact({ required: ['work'] }, (boards) => {
        const [entry] = readTables(boards.get('work')?.tree ?? {}, 'card')
        entry.autopilot_run = { id: 'run', state }
        return { changed: ['work'], result: undefined }
      })
    }
    const triage = () => tools.call('kanban_card_triage', { board: 'work', card })
    await setRun('verifying')
    await expect(triage()).rejects.toThrow(/Autopilot is running/)
    expect(asked).toBe(0)
    await setRun('stopped')
    whileJudging = () => setRun('starting')
    await expect(triage()).rejects.toThrow(/Autopilot is running/)
    const { cards } = await call('kanban_board', { board: 'work' })
    expect(cards).toHaveLength(1)
    expect(cards[0].readiness).toBeUndefined()
  })

  it('links the blockers afterwards when their board could not be written with the cut', async () => {
    const upstream = (await call('kanban_card_add', { board: 'infra', title: 'Schema' })).cards[0]
      .id
    const parent = (await call('kanban_card_add', { board: 'work', title: 'Export' })).cards[0].id
    await call('kanban_card_link', { board: 'work', card: parent, blocked_by: `infra/${upstream}` })
    const store = createAeroKanbanStore(root)
    let failures = 2
    await runAeroKanbanTriage({
      store: {
        ...store,
        transact: async (options, apply) => {
          if (!options.all || failures === 0) {
            return store.transact(options, apply)
          }
          failures -= 1
          // the card's own board is written first, then the blocker's fails
          await store.transact(options, (boards) => ({ ...apply(boards), changed: ['work'] }))
          throw new Error('EBUSY; boards already written: work; not written: infra')
        }
      },
      location: await resolveAeroDataLocation(root),
      stem: 'work',
      cardId: parent,
      grant: async () => ({ level: 'suggest', stopped: false }),
      judge: async () => async () => JSON.stringify(ANSWER)
    })
    const { cards } = await call('kanban_board', { board: 'work' })
    const pieces = cards.filter((card) => card.split_from === parent).map((card) => card.id)
    expect(pieces).toHaveLength(2)
    expect((await call('kanban_board', { board: 'infra' })).cards[0].blocks).toEqual(
      [parent, ...pieces].map((id) => `work/${id}`)
    )
  })
})

describe('a file an agent attaches', () => {
  it('is copied byte for byte, and only from an existing local file', async () => {
    const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
    const card = cards[0].id
    const bytes = Buffer.from([0, 255, 13, 10, 26, 128])
    const source = join(root, 'evidence.PNG')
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

  it('never comes from outside the project or the chat folders, through a link, or from a secret', async () => {
    const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
    const attach = (src: string) =>
      tools.call('kanban_card_attach', { board: 'work', card: cards[0].id, src })
    const place = async (...path: string[]) => {
      const file = join(...path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, 'private', 'utf8')
      return file
    }
    const outside = await place(profile, 'notes.txt')
    await expect(attach(outside)).rejects.toThrow(/must be inside this project/)
    await expect(
      attach(`${root}${sep}..${sep}${basename(profile)}${sep}notes.txt`)
    ).rejects.toThrow(/must be inside this project/)
    // a junction needs no privilege on Windows, unlike a file link
    await symlink(profile, join(root, 'linked'), 'junction')
    await expect(attach(join(root, 'linked', 'notes.txt'))).rejects.toThrow(
      /must be inside this project/
    )
    if (process.platform !== 'win32') {
      await symlink(outside, join(root, 'link.txt'))
      await expect(attach(join(root, 'link.txt'))).rejects.toThrow(/is a link/)
    }
    for (const secret of [
      '.env',
      '.env.local',
      'prod.env',
      'id_ed25519',
      'server.PEM',
      'credentials.json',
      '.npmrc',
      'terraform.tfstate',
      'terraform.tfstate.backup',
      'prod.tfvars',
      'token.json',
      '.mcp.json',
      'deploy_rsa',
      'ssh_host_ed25519_key',
      'app.env.local',
      '.git/config',
      '.ssh/known_hosts'
    ]) {
      await expect(attach(await place(root, 'sub', secret))).rejects.toThrow(/looks like a secret/)
    }
    await attach(await place(profile, 'chat-scratch', 'a', 'chart.txt'))
    await attach(await place(profile, 'agent-session-attachments', 'b', 'spec.txt'))
    await expect(attach(await place(profile, 'chat-scratch', 'a', '.env'))).rejects.toThrow(
      /looks like a secret/
    )
    const stored = JSON.parse(await tools.call('kanban_board', { board: 'work' })).card[0]
    expect(stored.attachments.map((file: { name: string }) => file.name)).toEqual([
      'chart.txt',
      'spec.txt'
    ])
  })

  it('is refused as a stream or with a second hard link, and only secret names are secrets', async () => {
    const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
    const attach = (src: string) =>
      tools.call('kanban_card_attach', { board: 'work', card: cards[0].id, src })
    const outside = join(profile, 'private.txt')
    await writeFile(outside, 'private', 'utf8')
    await link(outside, join(root, 'notes.txt'))
    await expect(attach(join(root, 'notes.txt'))).rejects.toThrow(/another hard link/)
    if (process.platform === 'win32') {
      await writeFile(join(root, 'ok.txt'), 'fine', 'utf8')
      await writeFile(join(root, 'ok.txt:ads'), 'hidden', 'utf8')
      await expect(attach(join(root, 'ok.txt:ads'))).rejects.toThrow(/names a stream/)
    }
    await writeFile(join(root, 'id_card.png'), 'picture', 'utf8')
    const board = JSON.parse(await attach(join(root, 'id_card.png')))
    expect(board.card[0].attachments[0].name).toBe('id_card.png')
  })

  it('may come from another worktree of the project', async () => {
    const { cards } = await call('kanban_card_add', { board: 'work', title: 'Export' })
    const git = (...args: string[]) =>
      runAeroNyaGit(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args])
    await git('init', '-q')
    await git('commit', '-q', '--allow-empty', '-m', 'start')
    await git('worktree', 'add', '-q', join(profile, 'tree'))
    const file = join(profile, 'tree', 'result.txt')
    await writeFile(file, 'done', 'utf8')
    const args = { board: 'work', card: cards[0].id, src: file }
    const board = JSON.parse(await tools.call('kanban_card_attach', args))
    expect(board.card[0].attachments[0].name).toBe('result.txt')
  })
})
