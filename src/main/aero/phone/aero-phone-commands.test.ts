import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AeroQuotaReading } from '../../../shared/aero/aero-quota-readings'
import type { TelegramUpdate } from '../../telegram/telegram-api-types'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'
import type { AeroPhoneQuestion } from './aero-phone-ask'
import type { AeroPhoneChoice } from './aero-phone-choice'
import { createAeroPhoneDesk, type AeroPhoneDeskDeps } from './aero-phone-desk'

const HOUR = 60 * 60_000
const SECRET = ['ghp', 'A'.repeat(36)].join('_')
const wren = { telegramBotId: '1', ownerUserId: '7' }
const robin = { telegramBotId: '2', ownerUserId: '8' }

type Message = { bot: string; chatId: string; text: string; tokens: string[] }

let chosen: AeroPhoneChoice | null
let sent: Message[]
let down: boolean
let stopped: boolean
let changed: () => void
let asked: AeroPhoneQuestion[]
let answer: (question: AeroPhoneQuestion) => Promise<string>
let readings: AeroQuotaReading[]
let now: number
let nextId: number
let deps: AeroPhoneDeskDeps
let desk: ReturnType<typeof createAeroPhoneDesk>

const memoryFile = () => join(aeroUserDataPath(), 'aero-phone-memory.json')
const texts = () => sent.map(({ text }) => text)
const says = (text: string, from = 7): TelegramUpdate => ({
  update_id: nextId++,
  message: {
    message_id: 1,
    date: 1,
    chat: { id: from, type: 'private' },
    from: { id: from, is_bot: false, first_name: 'Ada' },
    text
  }
})
const session = (usedPercent: number, resetsAt: number): AeroQuotaReading => ({
  key: 'claude:default:session',
  provider: 'claude',
  kind: 'session',
  window: { usedPercent, windowMinutes: 300, resetsAt, resetDescription: null },
  reached: usedPercent >= 80
})

beforeEach(() => {
  chosen = wren
  sent = []
  down = false
  stopped = false
  changed = () => {}
  asked = []
  answer = async () => 'fine'
  readings = []
  now = Date.UTC(2026, 11, 7, 12)
  nextId = 1
  deps = {
    saved: () => chosen,
    chosen: () => chosen,
    client: (bot) => ({
      sendMessage: async (input) => {
        if (down) {
          throw new Error('down')
        }
        const tokens = (input.replyMarkup?.inline_keyboard ?? [])
          .flat()
          .flatMap((button) => ('callback_data' in button ? [String(button.callback_data)] : []))
        sent.push({ bot, chatId: String(input.chatId), text: input.text, tokens })
        return { message_id: 1, date: 1, chat: { id: 7, type: 'private' } }
      },
      editMessageText: async () => true,
      answerCallbackQuery: async () => true
    }),
    claim: async () => true,
    projects: async () => [],
    services: () => {
      throw new Error('decisions are not under test')
    },
    retriage: async () => undefined,
    language: () => 'en',
    notes: async () => [],
    automations: () => [],
    runAutomation: async () => {},
    stopped: async () => stopped,
    onControlChange: (listener) => {
      changed = listener
      return () => {}
    },
    answer: (question) => {
      asked.push(question)
      return answer(question)
    },
    quota: async () => readings,
    places: () => [{ id: 'p', name: 'Project' }],
    routines: () => [],
    workspaces: async () => [],
    stop: async () => {},
    now: () => now
  }
  desk = createAeroPhoneDesk(deps)
})
afterEach(async () => {
  desk.reset()
  await rm(memoryFile(), { force: true })
})

test('the commands that read or spend answer nobody but the owner, and nobody while off', async () => {
  for (const command of ['/ask why?', '/routines', '/agents', '/ws']) {
    expect(await desk.gate(wren, says(command, 9))).toBe(true)
    chosen = null
    expect(await desk.gate(wren, says(command))).toBe(false)
    chosen = wren
  }
  // The owner's own command comes last, so anything the others got would be there before it.
  await desk.gate(wren, says('/ask mine?'))
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent.every(({ bot, chatId }) => bot === '1' && chatId === '7')).toBe(true)
  expect(asked.map(({ question }) => question)).toEqual(['mine?'])
})

test('an answer is redacted and no line of it can pose as Aero', async () => {
  answer = async () =>
    `Token ${SECRET} in ${join(homedir(), 'a.txt')}\nStopped Aero-owned work.\u2028Merged`
  await desk.gate(wren, says('/ask why?'))
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  const [title, ...lines] = sent[1].text.split('\n')
  expect(title).toContain('from an agent, not from Aero')
  expect(lines).toHaveLength(3)
  expect(lines.every((line) => line.startsWith('> '))).toBe(true)
  expect(sent[1].text).toContain('[redacted:github-token]')
  expect(sent[1].text).not.toContain(SECRET)
  expect(sent[1].text.toLowerCase()).not.toContain(homedir().toLowerCase())
})

test('Stop refuses a question and ends the one being answered', async () => {
  stopped = true
  await desk.gate(wren, says('/ask why?'))
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  expect(asked).toEqual([])

  stopped = false
  answer = ({ signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    })
  await desk.gate(wren, says('/ask why?'))
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  // One at a time: a second question must not spend as well.
  await desk.gate(wren, says('/ask and this?'))
  await vi.waitFor(() => expect(sent).toHaveLength(3))
  stopped = true
  changed()
  await vi.waitFor(() => expect(sent).toHaveLength(4))
  expect(texts()[3]).toContain('Aero is stopped')
  expect(asked).toHaveLength(1)
})

test('an answer never reaches a bot chosen after the question', async () => {
  let release = (_text: string) => {}
  answer = () => new Promise((resolve) => (release = resolve))
  await desk.gate(wren, says('/ask why?'))
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  desk.reset()
  chosen = robin
  expect(asked[0].signal.aborted).toBe(true)
  release('for the first owner')
  await desk.announce()
  await desk.gate(robin, says('/routines', 8))
  await vi.waitFor(() => expect(sent.at(-1)?.bot).toBe('2'))
  expect(texts().join()).not.toContain('for the first owner')
  expect(sent.filter(({ bot }) => bot === '2')).toHaveLength(1)
})

test('a bot chosen while a command loads gets none of it, and no question starts', async () => {
  // Its own answer comes after whatever the first bot's command still had to say.
  const switchBots = async (release = () => {}) => {
    const before = sent.length
    desk.reset()
    chosen = robin
    release()
    await desk.gate(robin, says('/routines', 8))
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(before))
    chosen = wren
    desk = createAeroPhoneDesk(deps)
  }
  // `/ask` lists the workspaces too when no project is chosen.
  deps.places = () => ['p', 'q'].map((id) => ({ id, name: id }))
  for (const command of ['/ws', '/agents', '/ask why?']) {
    const loading = Promise.withResolvers<[]>()
    const load = vi.fn(() => loading.promise)
    deps.workspaces = load
    desk = createAeroPhoneDesk(deps)
    await desk.gate(wren, says(command))
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    await switchBots(() => loading.resolve([]))
  }
  // The memory that holds the chosen project is still being read here.
  deps.places = () => [{ id: 'p', name: 'Project' }]
  desk = createAeroPhoneDesk(deps)
  await desk.gate(wren, says('/ask why?'))
  await switchBots()

  expect(asked).toEqual([])
  expect(sent.map(({ bot, chatId }) => [bot, chatId])).toEqual([1, 2, 3, 4].map(() => ['2', '8']))
  expect(texts().every((text) => text.startsWith('No automations'))).toBe(true)
})

test('a quota alert is sent once per window, also after a restart', async () => {
  const reset = now + 3 * HOUR
  readings = [session(10, reset)]
  await desk.announce()
  readings = [session(85, reset)]
  await desk.announce()
  expect(texts()).toEqual([expect.stringContaining('85% used')])

  // Dips, small changes of the reported reset and a restart do not make it news.
  readings = [session(79, reset)]
  await desk.announce()
  readings = [session(90, reset + 60_000)]
  await desk.announce()
  desk = createAeroPhoneDesk(deps)
  await desk.announce()
  expect(sent).toHaveLength(1)

  now = reset + 60_000
  readings = [session(5, reset + 5 * HOUR)]
  await desk.announce()
  readings = [session(81, reset + 5 * HOUR)]
  await desk.announce()
  expect(sent).toHaveLength(2)
})

test('an unsent quota alert is tried again after a restart, but never by a newly chosen bot', async () => {
  const reset = now + 3 * HOUR
  readings = [session(10, reset)]
  await desk.announce()
  readings = [session(85, reset)]
  down = true
  await expect(desk.announce()).rejects.toThrow('down')
  desk = createAeroPhoneDesk(deps)
  await expect(desk.announce()).rejects.toThrow('down')

  down = false
  desk.reset()
  chosen = robin
  await desk.announce()
  await desk.announce()
  expect(sent).toEqual([])

  desk.reset()
  chosen = wren
  await rm(memoryFile(), { force: true })
  desk = createAeroPhoneDesk(deps)
  readings = [session(10, reset)]
  await desk.announce()
  readings = [session(85, reset)]
  down = true
  await expect(desk.announce()).rejects.toThrow('down')
  down = false
  desk = createAeroPhoneDesk(deps)
  await desk.announce()
  await desk.announce()
  expect(sent).toHaveLength(1)
})
