import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { createAeroKanbanTools } from '../../../cli/aero/aero-kanban-tools'
import { moveAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'
import { aeroOutcomeToTable, parseAeroAgentOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { readTables, setKnownKey } from '../../../shared/aero/aero-kanban-tables'
import { FakeTelegramServer } from '../../telegram/__tests__/fake-telegram-server'
import type { TelegramUpdate } from '../../telegram/telegram-api-types'
import { TelegramBotApiClient } from '../../telegram/telegram-bot-api'
import { readAeroDecisionLog } from '../autonomy/aero-decision-log'
import { createAeroPhoneDecisions } from './aero-phone-decisions'
import { createAeroPhoneDesk, type AeroPhoneDeskDeps } from './aero-phone-desk'
import { createAeroPhoneNotes } from './aero-phone-notes'
import { aeroPhoneText } from './aero-phone-text'

const OWNER = 5001
const STRANGER = 6002
const BOT = '800303'
const TOKEN = [BOT, `TEST_ONLY_wren_${'y'.repeat(24)}`].join(':')
const PR = 'https://github.com/o/r/pull/7'
const SECRET = ['ghp', 'A'.repeat(36)].join('_')
const ONLY_TELEGRAM = [
  `12345678:AA${'x1Y'.repeat(11)}`,
  `AIza${'aB3x_'.repeat(7)}`,
  ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_'),
  ['glpat', 'aB3x'.repeat(5)].join('-'),
  `npm_${'a1B2'.repeat(9)}`
]
const cred = { telegramBotId: BOT, ownerUserId: String(OWNER) }

/** The default second is too short on a loaded machine. */
const until = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 15_000 })

let data: string, root: string
let fake: FakeTelegramServer
let desk: ReturnType<typeof createAeroPhoneDesk>
let closed: string[]
let ran: string[]
let isStopped: boolean
let stops: number
let prompt: string
let nextId: number
let claimed: Set<number>
let deps: AeroPhoneDeskDeps

const calls = (method: string) =>
  fake.recordedCalls.filter((call) => call.method === method).map((call) => call.body)
const outbound = () => fake.recordedCalls.length
const message = (text: string, extra: object = {}): TelegramUpdate => {
  const id = nextId++
  return {
    update_id: id,
    message: {
      message_id: id,
      date: 1,
      chat: { id: OWNER, type: 'private' },
      from: { id: OWNER, is_bot: false, first_name: 'Maya' },
      text,
      ...extra
    }
  }
}
const pressed = (data: string, from = OWNER, chat = OWNER): TelegramUpdate => {
  const id = nextId++
  return {
    update_id: id,
    callback_query: {
      id: String(id),
      from: { id: from, is_bot: false, first_name: 'Maya' },
      data,
      message: { message_id: 1000, date: 1, chat: { id: chat, type: 'private' } }
    }
  }
}
type Sent = { text: string; tokens: Record<string, string> }
const cardOf = (body: Record<string, unknown>): Sent => {
  const markup = body.reply_markup
  const tokens: Record<string, string> = {}
  if (markup && typeof markup === 'object' && 'inline_keyboard' in markup) {
    for (const [button] of Array.isArray(markup.inline_keyboard) ? markup.inline_keyboard : []) {
      tokens[button.text] = button.callback_data
    }
  }
  return { text: String(body.text), tokens }
}
const delivery = async (): Promise<Sent> => {
  const before = calls('sendMessage').length
  expect(await desk.gate(cred, message('/inbox'))).toBe(true)
  await until(() => expect(calls('sendMessage').length).toBe(before + 1))
  return cardOf(calls('sendMessage')[before])
}
const edited = async (count: number): Promise<Sent> => {
  await until(() => expect(calls('editMessageText').length).toBe(count))
  return cardOf(calls('editMessageText')[count - 1])
}
const answered = (count: number) =>
  until(() => expect(calls('answerCallbackQuery').length).toBe(count))

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'aero-phone-'))
  root = join(data, 'Project')
  await mkdir(root)
  closed = []
  ran = []
  isStopped = false
  stops = 0
  prompt = 'write it'
  nextId = 1
  claimed = new Set()
  await createAeroKanbanTools(root).call('kanban_card_add', { board: 'work', title: 'Fix login' })
  await createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const doc = boards.get('work')!
    const [card] = readTables(doc.tree, 'card')
    const outcome = parseAeroAgentOutcome({
      status: 'done',
      summary: `Used ${SECRET} from ${join(homedir(), 'notes.txt')}`,
      pr: PR,
      branch: 'autopilot/fix-login'
    })
    const stamp = '2026-12-07T12:00:00+00:00'
    setKnownKey(card, 'outcome', aeroOutcomeToTable(outcome, stamp), aeroKanbanKeyOrder('card'))
    moveAeroKanbanCard(doc, String(card.id), { column: 'review' }, stamp)
    return { changed: ['work'], result: undefined }
  })
  fake = new FakeTelegramServer()
  await fake.start()
  fake.registerBot(TOKEN, { id: Number(BOT), is_bot: true, first_name: 'Wren' })
  const client = new TelegramBotApiClient({ token: TOKEN, apiBaseUrl: fake.baseUrl })
  let state = 'OPEN'
  deps = {
    saved: () => cred,
    chosen: () => cred,
    client: () => client,
    claim: async (_bot, id) => !claimed.has(id) && Boolean(claimed.add(id)),
    projects: async () => [{ root, name: 'Project' }],
    services: () => ({
      dataDirectory: data,
      authorize: async (path) => path,
      evaluate: async () => {},
      stopRuns: () => {},
      readSnapshot: async () => {
        throw new Error('credit is not under test')
      },
      openExternalGitHub: async () => ({
        repository: 'o/r',
        read: async () => ({ url: PR, state, headRefName: 'autopilot/fix-login' }),
        close: async (number) => {
          closed.push(number)
          state = 'CLOSED'
        }
      })
    }),
    retriage: async () => undefined,
    language: () => 'en',
    notes: async () => [],
    automations: () => [
      { id: 'nightly', name: 'Nightly report', project: 'Project', definition: prompt }
    ],
    runAutomation: async (id) => ran.push(id),
    stopped: async () => isStopped,
    onControlChange: () => () => {},
    answer: async () => '',
    quota: async () => null,
    places: () => [],
    routines: () => [],
    workspaces: async () => [],
    stop: async () => {
      stops += 1
    }
  }
  desk = createAeroPhoneDesk(deps)
})
afterEach(async () => {
  await fake.close()
  await rm(data, { recursive: true, force: true })
})

test('strangers, groups and forged presses are dropped without a word, even with a live button', async () => {
  const { tokens } = await delivery()
  const before = outbound()
  const stranger = { from: { id: STRANGER, is_bot: false, first_name: 'Eve' } }
  const dropped = [
    message('/stop', { ...stranger, chat: { id: STRANGER, type: 'private' } }),
    message('hello', { ...stranger, chat: { id: STRANGER, type: 'private' } }),
    message('/stop', { chat: { id: -100, type: 'supergroup' } }),
    pressed(tokens.Merge, STRANGER, STRANGER),
    pressed(tokens.Merge, STRANGER),
    pressed(tokens.Merge, OWNER, -100)
  ]
  for (const update of dropped) {
    expect(await desk.gate(cred, update)).toBe(true)
  }
  expect([outbound(), stops, closed]).toEqual([before, 0, []])
  // Still live: only its owner's press may use it up.
  await desk.gate(cred, pressed(tokens.Discard))
  expect((await edited(1)).tokens).toHaveProperty('Confirm: Discard')
})

test('an unpaired bot, another bot and another owner stay with upstream, as does ordinary chat', async () => {
  for (const other of [
    { telegramBotId: BOT },
    { telegramBotId: '1', ownerUserId: cred.ownerUserId },
    { telegramBotId: BOT, ownerUserId: String(STRANGER) }
  ]) {
    expect(await desk.gate(other, message('/stop'))).toBe(false)
  }
  expect(await desk.gate(cred, message('what is /stop?'))).toBe(false)
  expect(await desk.gate(cred, message('/stop', { forward_origin: { type: 'user' } }))).toBe(false)
  expect(await desk.gate(cred, pressed('p:upstream-card'))).toBe(false)
  expect([outbound(), stops]).toEqual([0, 0])
})

test('a decision is applied once, after its confirmation, and logged', async () => {
  const { tokens } = await delivery()
  await desk.gate(cred, pressed(tokens.Discard))
  const confirm = (await edited(1)).tokens['Confirm: Discard']
  expect(closed).toEqual([])
  await Promise.all([desk.gate(cred, pressed(confirm)), desk.gate(cred, pressed(confirm))])
  expect((await edited(2)).text).toBe('Discarded: Fix login')
  // Every button of that decision is spent, the first message's included.
  await desk.gate(cred, pressed(tokens.Merge))
  await desk.gate(cred, pressed(tokens.Discard))
  await answered(5)
  expect(calls('editMessageText')).toHaveLength(2)
  expect(closed).toEqual(['7'])
  expect((await readAeroDecisionLog(data)).map((entry) => [entry.kind, entry.choice])).toEqual([
    ['delivery', 'discard']
  ])
})

test('a button does nothing once the decision changed, was asked again, or the app restarted', async () => {
  const first = await delivery()
  const second = await delivery()
  await desk.gate(cred, pressed(first.tokens.Discard))
  await answered(1)
  expect(calls('editMessageText')).toEqual([])

  await desk.gate(cred, pressed(second.tokens.Discard))
  const confirm = (await edited(1)).tokens['Confirm: Discard']
  await createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const [card] = readTables(boards.get('work')!.tree, 'card')
    setKnownKey(card, 'desc', 'edited in the app', aeroKanbanKeyOrder('card'))
    return { changed: ['work'], result: undefined }
  })
  await desk.gate(cred, pressed(confirm))
  expect((await edited(2)).text).toContain('Nothing was done')

  const third = await delivery()
  const restarted = createAeroPhoneDesk(deps)
  await restarted.gate(cred, pressed(third.tokens.Discard))
  await answered(4)
  expect([calls('editMessageText').length, closed]).toEqual([2, []])
})

test('the phone can refuse a quota work block but never approve one', () => {
  const card = createAeroPhoneDecisions(deps)(
    { root, name: 'Project' },
    { kind: 'credit', key: 'credit:x', repo: '', reset: 2, day: '2026-12-07', defaultUntil: 1 }
  )
  expect(card.buttons?.map((button) => button.label)).toEqual(['Not today'])
})

test('/run starts nothing by itself, one press starts one run, and Stop is checked at the press', async () => {
  const list = async () => {
    const before = calls('sendMessage').length
    await desk.gate(cred, message('/run night'))
    await until(() => expect(calls('sendMessage').length).toBe(before + 1))
    return cardOf(calls('sendMessage')[before]).tokens['1. Nightly report']
  }
  const token = await list()
  expect(ran).toEqual([])
  await desk.gate(cred, pressed(token))
  await desk.gate(cred, pressed(token))
  expect((await edited(1)).text).toBe('Started: Nightly report [Project]')
  const edited1 = await list()
  prompt = 'delete it'
  await desk.gate(cred, pressed(edited1))
  expect((await edited(2)).text).toContain('changed since this list')
  const late = await list()
  isStopped = true
  await desk.gate(cred, pressed(late))
  expect((await edited(3)).text).toContain('Aero is stopped')
  expect(ran).toEqual(['nightly'])
})

test('an update delivered twice is handled once', async () => {
  const update = message('/stop')
  await desk.gate(cred, update)
  await desk.gate(cred, update)
  await until(() => expect(calls('sendMessage')).toHaveLength(1))
  expect(stops).toBe(1)
})

test('new decisions are announced once, and again only after a failed send', async () => {
  await desk.announce()
  expect(outbound()).toBe(0)
  await createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const [card] = readTables(boards.get('work')!.tree, 'card')
    setKnownKey(card, 'suggested', true, aeroKanbanKeyOrder('card'))
    return { changed: ['work'], result: undefined }
  })
  fake.injectNextError(TOKEN, 'sendMessage', { status: 500, errorCode: 500, description: 'down' })
  await expect(desk.announce()).rejects.toThrow('down')
  await desk.announce()
  await desk.announce()
  expect(calls('sendMessage')).toHaveLength(2)
})

test('secrets and the home folder never leave the computer', async () => {
  const { text } = await delivery()
  expect(text).toContain('Fix login')
  expect(text).toContain(PR)
  expect(text).toContain('[redacted:github-token]')
  expect(text).not.toContain(SECRET)
  expect(text.toLowerCase()).not.toContain(homedir().toLowerCase())
  // Clipping must not leave the start of a secret behind.
  expect(aeroPhoneText(`${'x '.repeat(10)}${SECRET}`, 40)).not.toContain('ghp_')
  expect(aeroPhoneText('at C:/Users/Maya/app and c:\\users\\maya\\b', 99, 'C:\\Users\\Maya')).toBe(
    'at ~/app and ~\\b'
  )
  expect(
    aeroPhoneText('/c/Users/Maya/a /mnt/c/users/maya/b /d/Users/Maya', 99, 'C:\\Users\\Maya')
  ).toBe('~/a ~/b /d/Users/Maya')
  expect(aeroPhoneText('/home/maya/a /c/home/x', 99, '/home/maya')).toBe('~/a /c/home/x')
  // Kinds the crash redactor may miss; the redactor of the bots' replies catches the rest.
  for (const token of ONLY_TELEGRAM) {
    expect(aeroPhoneText(`use ${token} now`)).toMatch(
      /^use (?:REDACTED-[a-z-]+|\[redacted:[a-z-]+\]) now$/
    )
  }
  const plain = 'Run npm test on http://localhost:3000/ and write to me@example.com, 12:30'
  expect(aeroPhoneText(plain)).toBe(plain)
  expect(JSON.stringify(fake.recordedCalls)).not.toContain(SECRET)
})

const ask = async (question: string, options: string[]) => {
  await createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const [card] = readTables(boards.get('work')!.tree, 'card')
    setKnownKey(card, 'clarifications', [{ id: 'q1', question, options, answer: '' }], [])
    return { changed: ['work'], result: undefined }
  })
  const before = calls('sendMessage').length
  await desk.gate(cred, message('/inbox'))
  await until(() => expect(calls('sendMessage').length).toBe(before + 2))
  return cardOf(calls('sendMessage')[before + 1])
}

test('an answer can be pressed only when the owner read it whole', async () => {
  const same = 'Keep the current database and only add the new column for now'
  const long = [`${same}, then drop it`, `${same}, then migrate`]
  const whole = await ask('Which way?', long)
  expect(whole.text).toContain(`1. ${long[0]}\n2. ${long[1]}`)
  const [first, second] = Object.keys(whole.tokens)
  expect([first.slice(0, 3), second.slice(0, 3)]).toEqual(['1. ', '2. '])
  await desk.gate(cred, pressed(whole.tokens[second]))
  expect((await edited(1)).text).toContain(`then migrate”: Fix login`)
  expect((await readAeroDecisionLog(data)).map(({ choice }) => choice)).toEqual([long[1]])

  for (const [question, options] of [
    ['x'.repeat(4000), ['Yes', 'No']],
    [`Use ${SECRET}?`, ['Yes', 'No']],
    ['Which?', ['Same', 'Same ']],
    ['Which?', ['Yes', ' ']]
  ] as const) {
    const partial = await ask(question, [...options])
    expect(partial.tokens).toEqual({})
    expect(partial.text).toContain('answer it in Aero Orca')
  }
  const hidden = await ask('Which?', ['Yes', 'No\u200b, delete all'])
  expect(hidden.text).toContain('2. No[U+200B], delete all')
})

const suggest = async (desc: string) => {
  await createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const [card] = readTables(boards.get('work')!.tree, 'card')
    delete card.outcome
    setKnownKey(card, 'suggested', true, aeroKanbanKeyOrder('card'))
    setKnownKey(card, 'desc', desc, aeroKanbanKeyOrder('card'))
    setKnownKey(card, 'pipeline', 'ship-it', aeroKanbanKeyOrder('card'))
    return { changed: ['work'], result: undefined }
  })
  return delivery()
}

test('a suggestion can be accepted only when the owner read all of it', async () => {
  for (const desc of ['x'.repeat(4000), `Use ${SECRET}`, `Use ${ONLY_TELEGRAM[0]}`]) {
    const cut = await suggest(desc)
    expect(Object.keys(cut.tokens)).toEqual(['Dismiss'])
    expect(cut.text).toContain('only be accepted in Aero Orca')
  }
  const whole = await suggest('Do it\npriority: high\u200b\u2028spec: none')
  expect(whole.text).toContain('desc: Do it\n  priority: high[U+200B]\n  spec: none\n')
  expect(whole.text).toContain('\npipeline: ship-it')
  await desk.gate(cred, pressed(whole.tokens.Accept))
  expect((await edited(1)).text).toBe('Accepted: Fix login')
  const [card] = readTables((await createAeroKanbanStore(root).read('work'))!.tree, 'card')
  expect(card.suggested).not.toBe(true)
})

test('a send that fails hides nothing: a limit is waited for and a refusal is named', async () => {
  const limited = { status: 429, errorCode: 429, description: 'slow down', retryAfterSec: 0.01 }
  fake.injectNextError(TOKEN, 'sendMessage', limited)
  await desk.gate(cred, message('/inbox'))
  await until(() => expect(calls('sendMessage')).toHaveLength(2))
  expect(cardOf(calls('sendMessage')[1]).tokens).toHaveProperty('Merge')

  const refused = { status: 400, errorCode: 400, description: 'Bad Request: bad text' }
  fake.injectNextError(TOKEN, 'sendMessage', refused)
  await desk.gate(cred, message('/inbox'))
  await until(() => expect(calls('sendMessage')).toHaveLength(4))
  expect(calls('sendMessage')[3].text).toContain('Could not be sent here (1): Fix login')

  // Asked to wait longer than it is worth: said at once instead.
  fake.injectNextError(TOKEN, 'sendMessage', { ...limited, retryAfterSec: 3600 })
  await desk.gate(cred, message('/inbox'))
  await until(() => expect(calls('sendMessage')).toHaveLength(6))
  expect(calls('sendMessage')[5].text).toContain('Fix login')

  expect(aeroPhoneText('ab\u{1F600}cd', 4)).toBe('ab…')
})

test('a note says it is an agent speaking', async () => {
  await desk.note('Merge accepted: Fix login', 'Project')
  expect(calls('sendMessage')[0].text).toBe(
    'Note from an agent: Merge accepted: Fix login\nProject'
  )
})

test('a note that could not be sent is sent once at a later look', async () => {
  fake.injectNextError(TOKEN, 'sendMessage', { status: 500, errorCode: 500, description: 'down' })
  await desk.note('Report', 'Project')
  await desk.announce()
  await desk.announce()
  expect(calls('sendMessage').map(({ text }) => text)).toEqual([
    'Note from an agent: Report\nProject',
    'Note from an agent: Report\nProject'
  ])
  // Another bot was chosen meanwhile: what waits, or fails late, is not for its owner.
  const sent: string[] = []
  let release = (_error?: Error) => {}
  let post = async (): Promise<void> => {
    throw new Error('down')
  }
  const hold = () =>
    new Promise<void>((resolve, reject) => {
      release = (error) => (error ? reject(error) : resolve())
    })
  const notes = createAeroPhoneNotes((text) => {
    sent.push(text)
    return post()
  })
  for (const title of ['one', 'two', 'three']) {
    await notes.note(title, '')
  }
  post = hold
  const retrying = notes.retry()
  notes.clear()
  release()
  await retrying
  const late = notes.note('four', '')
  notes.clear()
  release(new Error('down'))
  await late
  await notes.retry()
  expect(sent).toHaveLength(5)
})
