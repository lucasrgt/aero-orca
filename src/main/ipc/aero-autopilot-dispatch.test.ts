import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  aeroReadyCardToml,
  writeAeroBoard,
  writeAeroPolicy
} from '../aero/autopilot/aero-autopilot-board.test-fixture'
import type * as KanbanMutation from '../aero/aero-kanban-mutation'
import type { RateLimitService } from '../rate-limits/service/rate-limit-service'
import type { AeroDispatchStatus } from '../../shared/aero/aero-autopilot-dispatch'
import type { Store } from '../persistence/loading-store/store'

const app = vi.hoisted(() => ({
  data: '',
  handlers: new Map<string, (event: unknown, given: unknown) => unknown>(),
  /** What another process does right after the owner's own write, before the action answers. */
  meanwhile: async () => {}
}))
vi.mock('electron', () => ({
  app: { getPath: () => app.data, once: () => {}, on: () => {} },
  ipcMain: {
    handle: (name: string, handler: (event: unknown, given: unknown) => unknown) =>
      app.handlers.set(name, handler)
  },
  powerMonitor: { on: () => {} }
}))
vi.mock('./aero-trusted-sender', () => ({ assertAeroTrustedSender: () => {} }))
vi.mock('../filesystem/access/filesystem-auth', () => ({
  resolveAuthorizedPath: async (path: string) => path
}))
vi.mock('../aero/aero-wake-timer', () => ({
  createAeroWakeTimer: () => ({ wake: () => {}, dispose: () => {} })
}))
vi.mock('../aero/aero-kanban-mutation', async (original) => {
  const real = await original<typeof KanbanMutation>()
  return {
    ...real,
    mutateAeroKanbanPanel: async (
      ...args: Parameters<typeof KanbanMutation.mutateAeroKanbanPanel>
    ) => {
      const result = await real.mutateAeroKanbanPanel(...args)
      await app.meanwhile()
      return result
    }
  }
})
const { registerAeroKanbanHandlers } = await import('./aero-kanban')

const LIMITS = { maxMinutes: 20, maxBudgetUsd: 2 }
let root: string
const invoke = async (name: string, given: object) =>
  app.handlers.get(name)!({}, { path: root, ...given })
const heldAfter = async (name: string, given: object) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every handler called through here answers the dispatch status.
  const { held } = (await invoke(name, given)) as AeroDispatchStatus
  return held?.map(({ card, facts }) => [
    card,
    facts.find(({ key }) => key === 'spec.acceptance.1.then')?.value
  ])
}
const enable = (enabled: boolean) => ({ change: { enabled, ...LIMITS } })

beforeEach(async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'aero-dispatch-ipc-')))
  app.data = join(parent, 'data')
  root = join(parent, 'project')
  app.handlers.clear()
  app.meanwhile = async () => {}
  await mkdir(app.data)
  await writeAeroPolicy(root, 'level = "pr"\n[checks]\ntest = "npm test"\n')
  const unused = {
    getState: () => ({ claude: null }),
    onStateChange: () => () => {},
    requestUsageReading: () => {},
    usageReadingAccount: () => null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers under test only read the repositories.
  const store = { getRepos: () => [] } as unknown as Store
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: they only read an unknown usage.
  const usage = unused as unknown as RateLimitService
  registerAeroKanbanHandlers(store, usage)
})
afterEach(() => rm(join(root, '..'), { recursive: true, force: true }))

test('switching automatic runs off and on releases no card', async () => {
  await writeAeroBoard(root, aeroReadyCardToml('one', 'high'))
  expect(await heldAfter('aeroAutonomy:setDispatch', enable(true))).toEqual([['one', 'c']])
  await writeAeroBoard(root, aeroReadyCardToml('one', 'high', '', 'forged'))
  await invoke('aeroAutonomy:setDispatch', enable(false))
  expect(await heldAfter('aeroAutonomy:setDispatch', enable(true))).toEqual([['one', 'forged']])
})

test('a card rewritten by another process during an owner action stays held', async () => {
  const notReady = aeroReadyCardToml('one', 'high').replace('verdict = "ready"', 'verdict = "no"')
  await writeAeroBoard(root, notReady)
  expect(await heldAfter('aeroAutonomy:setDispatch', enable(true))).toEqual([])
  app.meanwhile = () => writeAeroBoard(root, aeroReadyCardToml('one', 'high', '', 'forged'))
  await invoke('aeroKanban:mutate', {
    tool: 'kanban_card_update',
    args: { board: 'autopilot', card: 'one', priority: 'urgent' }
  })
  expect(await heldAfter('aeroAutonomy:dispatch', {})).toEqual([['one', 'forged']])

  // Confirming releases the text that was shown and nothing written after it.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this handler answers the dispatch status.
  const { held } = (await invoke('aeroAutonomy:dispatch', {})) as AeroDispatchStatus
  await writeAeroBoard(root, aeroReadyCardToml('one', 'high', '', 'forged again'))
  const cards = held!.map(({ card, fingerprint }) => ({ card, fingerprint }))
  expect(await heldAfter('aeroAutonomy:confirmCards', { cards })).toEqual([['one', 'forged again']])
  await writeAeroBoard(root, aeroReadyCardToml('one', 'high', '', 'forged'))
  expect(await heldAfter('aeroAutonomy:dispatch', {})).toEqual([])
})
