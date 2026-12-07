import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import type { Repo } from '../../../shared/repository/repo-types'
import { createAutomation } from '../../persistence/scheduling-automations/automation-definition-operations'
import {
  adoptStagedAeroDefinitions,
  type DefinitionsAdoptionDeps
} from './aero-import-definitions-adoption'
import {
  DEFINITIONS_PLAN_FILE,
  DEFINITIONS_RECEIPT_FILE
} from './aero-import-definitions-plan-file'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const repo: Repo = {
  id: 'r1',
  path: 'C:/src/agg',
  displayName: 'agg',
  kind: 'folder',
  badgeColor: '',
  addedAt: 1
}
const plan = {
  schema: 1,
  plannedAt: '2026-01-01T00:00:00.000Z',
  automations: [
    {
      sourceId: 'agg',
      repoId: 'r1',
      repoPath: repo.path,
      name: 'nightly',
      agent: 'claude',
      prompt: 'Review.',
      schedule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=7;BYMINUTE=30',
      extraAgentArgs: '--model claude-opus-5-5'
    },
    {
      sourceId: 'gone',
      repoId: 'r9',
      repoPath: 'C:/src/gone',
      name: 'orphan',
      agent: 'claude',
      prompt: 'x',
      schedule: 'FREQ=DAILY;BYHOUR=1;BYMINUTE=0'
    }
  ],
  bots: [
    { sourceId: 'agg', name: 'agg/designer', agent: 'claude', project: 'agg', soul: 'Persona.' }
  ]
}

async function profileWithPlan(body: typeof plan = plan) {
  const profile = await mkdtemp(join(tmpdir(), 'aero-adopt-'))
  roots.push(profile)
  await writeFile(join(profile, DEFINITIONS_PLAN_FILE), JSON.stringify(body))
  return profile
}

const readReceipt = async (profile: string) =>
  JSON.parse(await readFile(join(profile, DEFINITIONS_RECEIPT_FILE), 'utf8'))

/** Orca's own automation builder over a state, as the app's store runs it. */
function fakeApp(
  options: { failBots?: boolean; botsDisabled?: boolean; failFlush?: boolean } = {}
) {
  const state: PersistedState = { ...getDefaultPersistedState(tmpdir()), repos: [repo] }
  const botsMade: {
    id: string
    name: string
    soul?: string
    agent?: string
    skipKickoff?: boolean
  }[] = []
  const ended: string[] = []
  const deps: DefinitionsAdoptionDeps = {
    repos: () => state.repos,
    automations: () => state.automations ?? [],
    createAutomation: async (input, resolvedRepo) => {
      const automation = createAutomation(
        {
          state,
          storageAuthority: 'desktop',
          flush: () => undefined,
          recordCreated: () => undefined
        },
        input,
        { resolvedRepo }
      )
      if (options.failFlush) {
        throw new Error('disk full')
      }
      return automation
    },
    bots: () => botsMade,
    assertBotsEnabled: () => {
      if (options.botsDisabled) {
        throw new Error('Bots are turned off on this host')
      }
    },
    createBot: async (params) => {
      if (options.failBots) {
        throw new Error('bot_name_taken')
      }
      const id = `bot-${botsMade.length + 1}`
      botsMade.push({ ...params, id })
      return { id }
    },
    endBotFirstRun: async (id) => {
      ended.push(id)
    }
  }
  return { state, botsMade, ended, deps }
}

it('creates disabled automations through the store, then bots, and records the receipt', async () => {
  const profile = await profileWithPlan()
  const { state, botsMade, ended, deps } = fakeApp()
  await adoptStagedAeroDefinitions(profile, deps)
  expect(state.automations).toHaveLength(1)
  expect(state.automations[0]).toMatchObject({
    name: 'nightly',
    enabled: false,
    agentId: 'claude',
    projectId: 'r1',
    workspaceMode: 'existing',
    workspaceId: `r1::${repo.path}`,
    rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=7;BYMINUTE=30',
    extraAgentArgs: '--model claude-opus-5-5'
  })
  expect(botsMade).toMatchObject([{ name: 'agg/designer', soul: 'Persona.', skipKickoff: true }])
  expect(ended).toEqual(['bot-1'])
  const receipt = JSON.parse(await readFile(join(profile, DEFINITIONS_RECEIPT_FILE), 'utf8'))
  expect(receipt.status).toBe('complete')
  expect(receipt.results.map((r: { name: string; status: string }) => [r.name, r.status])).toEqual([
    ['nightly', 'created'],
    ['orphan', 'project-unavailable'],
    ['agg/designer', 'created']
  ])
  expect(receipt.results[0].id).toBe(state.automations[0].id)
  expect(receipt.results[2].id).toBe('bot-1')
})

it('runs a gpt routine and specialist on the Codex agent', async () => {
  const profile = await profileWithPlan({
    ...plan,
    automations: [{ ...plan.automations[0], agent: 'codex', extraAgentArgs: '--model gpt-5.5' }],
    bots: [{ ...plan.bots[0], agent: 'codex' }]
  })
  const { state, botsMade, deps } = fakeApp()
  await adoptStagedAeroDefinitions(profile, deps)
  expect(state.automations[0]).toMatchObject({ agentId: 'codex', enabled: false })
  expect(botsMade[0]).toMatchObject({ agent: 'codex' })
})

it('records created only once the automation is durable', async () => {
  const profile = await profileWithPlan()
  const { deps } = fakeApp({ failFlush: true })
  await adoptStagedAeroDefinitions(profile, deps)
  const receipt = await readReceipt(profile)
  expect(receipt.status).toBe('incomplete')
  expect(receipt.results[0]).toMatchObject({
    name: 'nightly',
    status: 'failed',
    reason: 'disk full'
  })
})

it('skips bots with a reason when bots are turned off, and retries them later', async () => {
  const profile = await profileWithPlan()
  const off = fakeApp({ botsDisabled: true })
  await adoptStagedAeroDefinitions(profile, off.deps)
  expect(off.botsMade).toEqual([])
  const receipt = await readReceipt(profile)
  expect(receipt.status).toBe('incomplete')
  expect(receipt.results.at(-1)).toMatchObject({
    name: 'agg/designer',
    status: 'skipped',
    reason: 'Bots are turned off on this host'
  })
  const on = fakeApp()
  on.state.automations = off.state.automations
  await adoptStagedAeroDefinitions(profile, on.deps)
  expect(on.botsMade).toHaveLength(1)
  expect((await readReceipt(profile)).status).toBe('complete')
})

it('does not bring back what the owner deleted after an earlier launch created it', async () => {
  const profile = await profileWithPlan()
  const first = fakeApp({ failBots: true })
  await adoptStagedAeroDefinitions(profile, first.deps)
  // The owner deletes the imported automation; the bot is then made on the retry.
  const second = fakeApp()
  second.state.automations = []
  await adoptStagedAeroDefinitions(profile, second.deps)
  expect(second.state.automations).toEqual([])
  expect(second.botsMade).toHaveLength(1)
  const receipt = await readReceipt(profile)
  expect(receipt.results.map((r: { name: string; status: string }) => [r.name, r.status])).toEqual([
    ['nightly', 'created'],
    ['orphan', 'project-unavailable'],
    ['agg/designer', 'created']
  ])
})

it('ends the first run of a bot an earlier launch made but never finished', async () => {
  const profile = await profileWithPlan()
  const app = fakeApp()
  app.botsMade.push({ id: 'bot-9', name: 'AGG/Designer' })
  await adoptStagedAeroDefinitions(profile, app.deps)
  expect(app.ended).toEqual(['bot-9'])
  expect((await readReceipt(profile)).results.at(-1)).toMatchObject({
    status: 'already-imported',
    id: 'bot-9'
  })
})

it('builds the workspace from the project path and refuses a project that moved', async () => {
  const moved = await profileWithPlan({
    ...plan,
    automations: [{ ...plan.automations[0], repoPath: 'C:/src/elsewhere' }],
    bots: []
  })
  const app = fakeApp()
  await adoptStagedAeroDefinitions(moved, app.deps)
  expect(app.state.automations).toEqual([])
  expect((await readReceipt(moved)).results[0]).toMatchObject({
    status: 'project-unavailable',
    reason: 'The project now points at another folder'
  })
  // The same folder written another way still matches, and the id follows the repo's own path.
  const sameFolder = await profileWithPlan({
    ...plan,
    automations: [{ ...plan.automations[0], repoPath: 'c:\\src\\AGG\\' }],
    bots: []
  })
  const other = fakeApp()
  await adoptStagedAeroDefinitions(sameFolder, other.deps)
  expect(other.state.automations[0].workspaceId).toBe(`r1::${repo.path}`)
})

it('never creates anything twice and does nothing without a plan', async () => {
  const profile = await profileWithPlan()
  const first = fakeApp()
  await adoptStagedAeroDefinitions(profile, first.deps)
  await adoptStagedAeroDefinitions(profile, first.deps)
  expect(first.state.automations).toHaveLength(1)
  expect(first.botsMade).toHaveLength(1)
  const empty = await mkdtemp(join(tmpdir(), 'aero-adopt-'))
  roots.push(empty)
  await adoptStagedAeroDefinitions(empty, first.deps)
  expect(await readFile(join(empty, DEFINITIONS_RECEIPT_FILE), 'utf8').catch(() => null)).toBeNull()
})

it('retries what failed on later opens and gives up after three attempts', async () => {
  const profile = await profileWithPlan()
  const failing = fakeApp({ failBots: true })
  await adoptStagedAeroDefinitions(profile, failing.deps)
  const first = JSON.parse(await readFile(join(profile, DEFINITIONS_RECEIPT_FILE), 'utf8'))
  expect(first).toMatchObject({ status: 'incomplete', attempts: 1 })
  // The automation made on the first open is not made again; the bot now succeeds.
  const healed = fakeApp()
  healed.state.automations = failing.state.automations
  await adoptStagedAeroDefinitions(profile, healed.deps)
  expect(JSON.parse(await readFile(join(profile, DEFINITIONS_RECEIPT_FILE), 'utf8'))).toMatchObject(
    {
      status: 'complete',
      attempts: 2
    }
  )
  expect(healed.state.automations).toHaveLength(1)
  expect(healed.botsMade).toHaveLength(1)

  const stuck = await profileWithPlan()
  for (let open = 0; open < 5; open += 1) {
    await adoptStagedAeroDefinitions(stuck, fakeApp({ failBots: true }).deps)
  }
  expect(JSON.parse(await readFile(join(stuck, DEFINITIONS_RECEIPT_FILE), 'utf8')).attempts).toBe(3)
})
