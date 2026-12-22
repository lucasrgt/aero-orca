import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AeroChatLoop } from '../../../shared/aero/aero-chat-loop'
import { AeroLoopDriver } from './aero-loop-driver'
import type { AeroLoopChat } from './aero-loop-chat'
import { aeroLoopMessage } from './aero-loop-signal'
import type { AeroLoopChatView, AeroLoopTurn } from './aero-loop-step'
import { AeroLoopsStore } from './aero-loops-store'

const MINUTE = 60_000
const START = 1_800_000_000_000

const LOOP: AeroChatLoop = {
  id: 'loop',
  sessionId: 'chat',
  prompt: 'fix the next failing test',
  max: 3,
  turn: 0,
  createdAt: START,
  phase: { kind: 'waiting', why: 'idle', until: 0 },
  paused: null,
  seenTurn: null,
  stopHandledAt: START,
  idleStreak: 0,
  errorStreak: 0
}

let root: string
let stores: AeroLoopsStore[] = []
let now: number
let stopEngaged: boolean
let full: boolean
let overBudget: boolean
/** A chat that, like the host, takes each operation id once. */
let chat: AeroLoopChat & {
  view: AeroLoopChatView
  canceled: string[]
  delivered: string[]
  texts: string[]
  dieAfterDelivery: boolean
  cleared: string[]
  clears: boolean
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-loops-'))
  now = START
  stopEngaged = false
  full = false
  overBudget = false
  let minted: string | null = null
  chat = {
    view: {
      closed: false,
      idle: true,
      message: 'unsent',
      answeredBy: null,
      turns: [],
      stoppedAt: null
    },
    canceled: [],
    delivered: [],
    texts: [],
    dieAfterDelivery: false,
    cleared: [],
    clears: true,
    read: async (loop) => ({
      ...chat.view,
      turns: chat.view.turns.slice(
        chat.view.turns.findIndex((turn) => turn.id === loop.seenTurn) + 1
      ),
      message:
        loop.phase.kind === 'turn' && loop.phase.operationId === minted
          ? chat.view.message === 'unsent'
            ? 'delivered'
            : chat.view.message
          : 'unsent'
    }),
    send: async (loop, operationId) => {
      if (!chat.delivered.includes(operationId)) {
        chat.delivered.push(operationId)
        chat.texts.push(aeroLoopMessage(loop))
        minted = operationId
        chat.view = { ...chat.view, idle: false }
      }
      if (chat.dieAfterDelivery) {
        throw new Error('app died')
      }
      return 'sent'
    },
    release: async () => {},
    cancel: async (_loop, operationId) => {
      chat.canceled.push(operationId)
      endTurn(`cancelled-${operationId}`, '', { end: 'cancelled' })
    },
    handoff: async () => (full ? 'HANDOFF' : null),
    clear: async (_loop, operationId) => {
      chat.cleared.push(operationId)
      full = false
      return chat.clears
    }
  }
})
afterEach(async () => {
  // A save still on its way would put a file back into the folder being removed.
  await Promise.all(stores.map((store) => store.saved().catch(() => {})))
  stores = []
  await rm(root, { recursive: true, force: true })
})

const file = () => join(root, 'loops.json')

/** A new store and driver over the same file is what a restart leaves. */
async function boot(): Promise<{ store: AeroLoopsStore; driver: AeroLoopDriver }> {
  let minted = 0
  const store = await AeroLoopsStore.open(file(), () => {})
  stores.push(store)
  const driver = new AeroLoopDriver({
    store,
    chat,
    globalStop: async () => stopEngaged,
    rotation: async () => true,
    overBudget: async () => overBudget,
    now: () => now,
    mintOperationId: (at) => `${at}-${String((minted += 1)).padStart(32, '0')}`
  })
  return { store, driver }
}

/** The turn that answers the loop's message, or the user's when `own` is false. */
function endTurn(
  id: string,
  reply: string,
  {
    own = true,
    idle = true,
    ...over
  }: Partial<AeroLoopTurn> & { own?: boolean; idle?: boolean } = {}
): void {
  chat.view = {
    ...chat.view,
    idle,
    ...(own ? { answeredBy: id } : {}),
    ...(over.end === 'cancelled' ? { stoppedAt: (now += 1) } : {}),
    turns: [...chat.view.turns, { id, end: 'success', reply, limit: null, ...over }]
  }
}

describe('AeroLoopDriver', () => {
  it('repeats until the done signal, and stops at the turn limit without one', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    endTurn('t1', 'one fixed\n⟦LOOP-CONTINUE⟧')
    await driver.tick()
    // The same ended turn is never judged twice.
    chat.view = { ...chat.view, idle: true }
    await driver.tick()
    expect(chat.delivered).toHaveLength(2)

    endTurn('t2', 'I will not write ⟦LOOP-STOP⟧ until it is done.\nStill going.')
    await driver.tick()
    expect(chat.delivered).toHaveLength(3)
    endTurn('t3', 'more to do')
    await driver.tick()
    expect(store.get('loop')).toMatchObject({ turn: 3, phase: { kind: 'ended', why: 'cap' } })
    expect(chat.delivered).toHaveLength(3)

    store.update('loop', () => null)
    store.add(LOOP)
    await driver.tick()
    endTurn('t4', 'all green\n**⟦LOOP-STOP⟧**')
    await driver.tick()
    expect(store.get('loop')?.phase).toEqual({ kind: 'ended', why: 'done' })
  })

  it('does not send twice when the app dies between the delivery and saving it', async () => {
    const first = await boot()
    first.store.add(LOOP)
    chat.dieAfterDelivery = true
    await first.driver.tick()
    await first.store.saved()

    chat.dieAfterDelivery = false
    const second = await boot()
    expect(second.store.get('loop')?.phase).toMatchObject({ kind: 'turn', sent: false })
    await second.driver.tick()
    expect(chat.delivered).toHaveLength(1)
    endTurn('t1', '⟦LOOP-STOP⟧')
    await second.driver.tick()
    expect(chat.delivered).toHaveLength(1)
    expect(second.store.get('loop')?.phase.kind).toBe('ended')
  })

  it('sends nothing whose state could not be saved', async () => {
    const store = await AeroLoopsStore.open(join(root, 'loops.json', 'under-a-file'), () => {})
    stores.push(store)
    await import('node:fs/promises').then((fs) => fs.writeFile(file(), 'not a folder'))
    const driver = new AeroLoopDriver({
      store,
      chat,
      globalStop: async () => false,
      rotation: async () => false,
      overBudget: async () => false,
      now: () => now,
      mintOperationId: (at) => `${at}-${'a'.repeat(32)}`
    })
    store.add(LOOP)
    await driver.tick()
    expect(chat.delivered).toEqual([])
  })

  it('sends nothing over a dollar budget, then goes on where it was', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    overBudget = true
    endTurn('t1', '⟦LOOP-CONTINUE⟧')
    await driver.tick()
    await driver.tick()
    driver.act('loop', 'now')
    await driver.wake('loop')
    expect(chat.delivered).toHaveLength(1)
    expect(store.get('loop')).toMatchObject({ turn: 1, phase: { why: 'budget' } })

    overBudget = false
    now += 5 * MINUTE
    await driver.tick()
    expect(store.get('loop')?.turn).toBe(2)
    expect(chat.texts[1]).not.toContain('was cut off')

    // A turn that was cut is still repeated under its number after the wait.
    overBudget = true
    endTurn('t2', '', { end: 'failure' })
    await driver.tick()
    now += 10 * MINUTE
    await driver.tick()
    expect(chat.delivered).toHaveLength(2)
    overBudget = false
    now += 5 * MINUTE
    await driver.tick()
    expect(store.get('loop')?.turn).toBe(2)
    expect(chat.texts[2]).toContain('was cut off')
  })

  it('waits as asked, keeps the wait through a user turn, then sends again', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    endTurn('t1', 'CI is running\n⟦LOOP-WAIT:20⟧')
    await driver.tick()
    now += 5 * MINUTE
    endTurn('user', 'Sure, noted.', { own: false })
    await driver.tick()
    expect(chat.delivered).toHaveLength(1)
    now += 15 * MINUTE
    await driver.tick()
    expect(chat.delivered).toHaveLength(2)
    expect(store.get('loop')?.turn).toBe(2)
  })

  it('repeats the same turn after a usage limit resets, and gives up after repeated errors', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    const resetsAt = now + 60 * MINUTE
    endTurn('t1', '', { end: 'failure', limit: { resetsAt } })
    await driver.tick()
    now = resetsAt
    await driver.tick()
    expect(chat.delivered).toHaveLength(1)
    now = resetsAt + 2 * MINUTE
    await driver.tick()
    expect(chat.delivered).toHaveLength(2)
    expect(store.get('loop')?.turn).toBe(1)
    expect(chat.texts[1]).toContain('was cut off')

    for (let failure = 2; failure < 20; failure += 1) {
      endTurn(`t${failure}`, '', { end: 'failure' })
      await driver.tick()
      now += 10 * MINUTE
      await driver.tick()
    }
    expect(store.get('loop')?.paused).toBe('errors')
    expect(chat.delivered).toHaveLength(9)
  })

  it('pauses when the user stops the turn or the global Stop is engaged, and resumes on request', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    endTurn('t1', '', { end: 'cancelled' })
    await driver.tick()
    now += 600 * MINUTE
    await driver.tick()
    expect(store.get('loop')?.paused).toBe('stopped')
    expect(chat.delivered).toHaveLength(1)

    driver.act('loop', 'resume')
    await driver.wake('loop')
    expect(chat.delivered).toHaveLength(2)

    // Even while the user has the loop paused, its own running turn is ended.
    driver.act('loop', 'pause')
    stopEngaged = true
    const { cancel } = chat
    chat.cancel = async () => {
      throw new Error('refused')
    }
    await driver.stopTurns()
    expect(chat.canceled).toEqual([])
    // A refused cancel is tried again, paused or not, until it lands.
    chat.cancel = cancel
    await driver.tick()
    await driver.tick()
    expect(chat.canceled).toEqual([chat.delivered[1]])
    expect(driver.due()).toEqual([])
    driver.act('loop', 'resume')
    await driver.wake('loop')
    expect(store.get('loop')?.paused).toBe('global-stop')
    expect(chat.delivered).toHaveLength(2)

    stopEngaged = false
    driver.act('loop', 'resume')
    await driver.wake('loop')
    expect(chat.delivered).toHaveLength(3)
    expect(store.get('loop')).toMatchObject({ turn: 1, paused: null })
    // That Resume does not excuse the next Stop.
    endTurn('t3', '', { end: 'cancelled' })
    await driver.tick()
    expect(store.get('loop')?.paused).toBe('stopped')
  })

  it('obeys a Stop and the done signal while other messages wait, and after later turns', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    endTurn('t1', '', { end: 'cancelled', idle: false })
    await driver.tick()
    expect(store.get('loop')?.paused).toBe('stopped')

    store.update('loop', () => null)
    store.add({ ...LOOP, seenTurn: 't1', stopHandledAt: now })
    chat.view = { ...chat.view, idle: true }
    await driver.tick()
    endTurn('t2', '', { end: 'cancelled', idle: false })
    endTurn('user', 'Done as you asked.', { own: false })
    await driver.tick()
    expect(store.get('loop')?.paused).toBe('stopped')
    expect(chat.delivered).toHaveLength(2)

    store.update('loop', () => null)
    store.add({ ...LOOP, seenTurn: 'user', stopHandledAt: now })
    await driver.tick()
    endTurn('t3', '⟦LOOP-STOP⟧', { idle: false })
    await driver.tick()
    expect(store.get('loop')?.phase).toEqual({ kind: 'ended', why: 'done' })
  })

  it('counts each Stop once: one before Resume or the loading of an older loop is handled', async () => {
    const { stopHandledAt: _, ...older } = LOOP
    await writeFile(file(), JSON.stringify([older]))
    chat.view = { ...chat.view, stoppedAt: 1 }
    const { store, driver } = await boot()
    await driver.tick()
    expect(chat.delivered).toHaveLength(1)

    store.update('loop', () => null)
    store.add(LOOP)
    chat.view = { ...chat.view, idle: true, stoppedAt: (now += 1) }
    await driver.tick()
    expect(store.get('loop')?.paused).toBe('stopped')
    driver.act('loop', 'resume')
    // Pressed again before the resumed loop has looked at the chat.
    chat.view = { ...chat.view, stoppedAt: (now += 1) }
    await driver.wake('loop')
    expect(store.get('loop')?.paused).toBe('stopped')
    expect(chat.delivered).toHaveLength(1)
    driver.act('loop', 'resume')
    await driver.wake('loop')
    expect(chat.delivered).toHaveLength(2)
  })

  it('keeps a queued message under its id through a Stop, and lets it go on Resume', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    const released: string[] = []
    chat.release = async (_loop, operationId) => void released.push(operationId)
    chat.view = { ...chat.view, message: 'held' }
    endTurn('user', '', { own: false, end: 'cancelled' })
    await driver.tick()
    expect(store.get('loop')?.paused).toBe('stopped')
    driver.act('loop', 'resume')
    await driver.wake('loop')
    await driver.tick()
    expect(released).toEqual(chat.delivered)
    expect(chat.delivered).toHaveLength(1)
  })

  it('keeps the wait its own turn asked for when a user turn ends in the same read', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    await driver.tick()
    endTurn('t1', '⟦LOOP-WAIT:20⟧')
    endTurn('user', 'Sure, noted.', { own: false })
    await driver.tick()
    expect(store.get('loop')?.phase).toEqual({
      kind: 'waiting',
      why: 'idle',
      until: START + 20 * MINUTE
    })
  })

  it('ignores what a turn older than its first message says', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    chat.view = { ...chat.view, idle: false }
    await driver.tick()
    endTurn('older', 'all green\n⟦LOOP-STOP⟧', { own: false })
    await driver.tick()
    expect(chat.delivered).toHaveLength(1)
    expect(store.get('loop')).toMatchObject({ turn: 1, seenTurn: 'older', phase: { kind: 'turn' } })
  })

  it('carries the handoff until a turn that has it succeeds', async () => {
    const { store, driver } = await boot()
    store.add({ ...LOOP, max: 9 })
    await driver.tick()
    full = true
    endTurn('t1', '⟦LOOP-CONTINUE⟧')
    await driver.tick()
    expect(chat.texts[1]).toContain('HANDOFF')
    endTurn('t2', '', { end: 'failure' })
    // The user's own turn never had it.
    endTurn('user', 'Noted.', { own: false })
    chat.view = { ...chat.view, answeredBy: 't2' }
    await driver.tick()
    expect(chat.texts[2]).toContain('HANDOFF')
    endTurn('t3', '⟦LOOP-CONTINUE⟧')
    await driver.tick()
    expect(chat.texts).toHaveLength(4)
    expect(chat.texts[3]).not.toContain('HANDOFF')
  })

  it('clears a full chat between turns and goes on at once, without counting it as progress or done', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    full = true
    await driver.tick()
    expect(chat.cleared).toEqual([])
    endTurn('t1', '⟦LOOP-CONTINUE⟧')
    await driver.tick()
    expect(chat.cleared).toHaveLength(1)
    expect(chat.delivered).toHaveLength(2)
    expect(chat.texts[1]).toContain('HANDOFF')
    expect(chat.texts[1]).toContain('turn 2 of 3')

    chat.clears = false
    full = true
    endTurn('t2', '⟦LOOP-CONTINUE⟧')
    await driver.tick()
    expect(chat.texts[2]).not.toContain('HANDOFF')
    endTurn('t3', '⟦LOOP-STOP⟧')
    await driver.tick()
    expect(store.get('loop')?.phase).toEqual({ kind: 'ended', why: 'done' })
  })

  it('carries a clear a restart interrupted through under the same operation', async () => {
    const first = await boot()
    first.store.add({
      ...LOOP,
      turn: 2,
      phase: {
        kind: 'rotating',
        operationId: `${START}-${'b'.repeat(32)}`,
        retry: false,
        handoff: 'HANDOFF'
      }
    })
    await first.store.saved()
    await (await boot()).driver.tick()
    expect(chat.cleared).toEqual([`${START}-${'b'.repeat(32)}`])
    expect(chat.texts).toHaveLength(1)
    expect(chat.texts[0]).toContain('HANDOFF')
  })

  it('does not send when the user stops the loop while it is deciding', async () => {
    const { store, driver } = await boot()
    store.add(LOOP)
    const run = driver.tick()
    driver.act('loop', 'stop')
    await run
    expect(chat.delivered).toEqual([])
    expect(store.read()).toEqual([])
  })
})
