import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAeroKanbanTools } from '../../../cli/aero/aero-kanban-tools'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import {
  aeroOutcomeToTable,
  parseAeroAgentOutcome,
  readStoredAeroOutcome
} from '../../../shared/aero/aero-kanban-outcome'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { moveAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'
import { readString, readTables, setKnownKey } from '../../../shared/aero/aero-kanban-tables'
import { readAeroKanbanPanel } from '../aero-kanban-panel'
import { decideAeroInboxItem } from '../autonomy/aero-decision-actions'
import { readAeroDecisionLog } from '../autonomy/aero-decision-log'
import type { AeroDecisionServices } from '../autonomy/aero-decision-inbox'
import type { AeroEvaluationPullRequest } from './aero-autopilot-evaluation-github'
import {
  evaluateAeroExternalDelivery,
  type AeroExternalDeliveryGitHub
} from './aero-autopilot-external-delivery'

const PR = 'https://github.com/o/r/pull/7'
const BRANCH = 'autopilot/delivered'
const VERIFIED = 'a'.repeat(40)
const FORGED = 'f'.repeat(40)
const MERGE_COMMIT = 'd'.repeat(40)
const STAMP = '2026-12-07T12:00:00+00:00'
let data: string, root: string, constellation: string, delivered: string

const pull = (extra: Partial<AeroEvaluationPullRequest> = {}): AeroEvaluationPullRequest => ({
  url: PR,
  state: 'OPEN',
  isDraft: false,
  headRefOid: VERIFIED,
  headRefName: BRANCH,
  baseRefOid: 'e'.repeat(40),
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  mergeCommit: null,
  statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }],
  ...extra
})

/** A fake `gh`: the PR stays as given until a merge call lands, then it reads as merged. */
function github(initial: Partial<AeroEvaluationPullRequest> = {}) {
  let current = pull(initial)
  const calls: string[] = []
  const fake: AeroExternalDeliveryGitHub & { calls: string[] } = {
    repository: 'o/r',
    calls,
    read: async () => current,
    close: async () => {
      calls.push('close')
    },
    merge: {
      view: async () => current,
      ready: async (_number, undo) => {
        calls.push(undo ? 'undraft' : 'ready')
        current = {
          ...current,
          isDraft: undo,
          mergeable: 'MERGEABLE',
          mergeStateStatus: undo ? 'DRAFT' : 'CLEAN'
        }
      },
      run: async (number, strategy, sha) => {
        calls.push(`merge ${number} --${strategy} ${sha}`)
        current = { ...current, state: 'MERGED', mergeCommit: { oid: MERGE_COMMIT } }
      }
    }
  }
  return fake
}
const open = (fake: AeroExternalDeliveryGitHub) => async () => fake
const merge = (extra: Record<string, unknown> = {}) => ({
  board: 'work',
  card: delivered,
  pr: PR,
  action: 'merge' as const,
  comment: '',
  ...extra
})
const run = (input: Record<string, unknown>, fake: AeroExternalDeliveryGitHub) =>
  evaluateAeroExternalDelivery({ path: root, ...input }, async (path) => path, open(fake), {
    constellationDirectory: constellation,
    sleep: async () => {}
  })
const record = (runs: unknown[], merges: unknown[] = []) =>
  Promise.all([
    writeFile(join(constellation, 'autopilot-runs.json'), JSON.stringify({ runs })),
    writeFile(join(constellation, 'autopilot-merges.json'), JSON.stringify({ merges }))
  ])
const verifiedRun = (head = VERIFIED) => ({
  ws: 'ws1',
  board: 'autopilot',
  card: delivered,
  pr: PR,
  branch: BRANCH,
  status: 'delivered',
  verification: { head, clean: true, tampered: false }
})
const cardOf = async () => {
  const doc = await createAeroKanbanStore(root).read('work')
  const card = doc && readTables(doc.tree, 'card').find((c) => readString(c, 'id') === delivered)
  if (!card) {
    throw new Error('missing card')
  }
  return card
}
const claim = (sha: string) =>
  createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const card = readTables(boards.get('work')!.tree, 'card')[0]
    const outcome = readStoredAeroOutcome(card)!
    setKnownKey(
      card,
      'outcome',
      aeroOutcomeToTable({ ...outcome, verified_sha: sha }, STAMP),
      aeroKanbanKeyOrder('card')
    )
    return { changed: ['work'], result: undefined }
  })
const untouched = async (fake: { calls: string[] }) => {
  expect(fake.calls.filter((call) => call !== 'view')).toEqual([])
  const card = await cardOf()
  expect(card.column).toBe('review')
  expect(card.outcome).not.toHaveProperty('evaluation')
  expect(card.outcome).not.toHaveProperty('merge')
}

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'aero-af-merge-'))
  root = join(data, 'Project')
  constellation = join(data, 'constellation')
  await mkdir(root)
  await mkdir(constellation)
  await createAeroKanbanTools(root).call('kanban_card_add', {
    board: 'work',
    title: 'Delivered by AeroFortress'
  })
  delivered = (await readAeroKanbanPanel(root, async (p) => p)).boards[0].cards[0].id
  await createAeroKanbanStore(root).transact({ required: ['work'] }, (boards) => {
    const doc = boards.get('work')!
    const outcome = parseAeroAgentOutcome({
      status: 'done',
      summary: 'Delivered a draft PR.',
      pr: PR,
      branch: BRANCH
    })
    setKnownKey(
      readTables(doc.tree, 'card')[0],
      'outcome',
      aeroOutcomeToTable({ ...outcome, verified_sha: VERIFIED }, STAMP),
      aeroKanbanKeyOrder('card')
    )
    moveAeroKanbanCard(doc, delivered, { column: 'review' }, STAMP)
    return { changed: ['work'], result: undefined }
  })
})
afterEach(() => rm(data, { recursive: true, force: true }))

test('merging merges the commit on record and settles the card in Done', async () => {
  await record([verifiedRun()])
  const fake = github()
  await run(merge({ comment: 'looks right' }), fake)
  expect(fake.calls).toEqual([`merge 7 --merge ${VERIFIED}`])
  const card = await cardOf()
  expect(card).toMatchObject({ column: 'done', phase: 'autopilot: merged' })
  expect(card.outcome).toMatchObject({
    status: 'done',
    merge: {
      state: 'merged',
      reason: 'Human approved merge',
      pr_number: 7n,
      strategy: 'merge',
      merge_commit: MERGE_COMMIT
    },
    evaluation: { action: 'merge', via: 'app', comment: 'looks right' }
  })
})

test('a card whose verified commit is forged is refused even when a record exists', async () => {
  await claim(FORGED)
  await record([verifiedRun()])
  const fake = github({ headRefOid: FORGED })
  await expect(run(merge(), fake)).rejects.toThrow('not the one AeroFortress verified')
  await untouched(fake)
})

test('the card alone is never proof: with no record Merge is refused and GitHub is not touched', async () => {
  const fake = github()
  const opened = vi.fn(async () => fake)
  await expect(
    evaluateAeroExternalDelivery({ path: root, ...merge() }, async (path) => path, opened, {
      constellationDirectory: constellation
    })
  ).rejects.toThrow('merge it on GitHub')
  expect(opened).not.toHaveBeenCalled()
  await untouched(fake)
  await expect(
    evaluateAeroExternalDelivery({ path: root, ...merge() }, async (path) => path, open(fake))
  ).rejects.toThrow('records folder is unknown')
})

test('a delivery AeroFortress still has queued is left to it', async () => {
  await record(
    [verifiedRun()],
    [
      {
        ws: 'ws1',
        card: delivered,
        pr_url: PR,
        branch: BRANCH,
        base_branch: 'main',
        verified_sha: VERIFIED,
        merge: { state: 'pending' }
      }
    ]
  )
  const fake = github()
  await expect(run(merge(), fake)).rejects.toThrow('decide in AeroFortress')
  await untouched(fake)
})

test('a head that moved since AeroFortress verified is refused', async () => {
  await record([verifiedRun()])
  const fake = github({ headRefOid: FORGED })
  await expect(run(merge(), fake)).rejects.toThrow('not the commit AeroFortress verified')
  await untouched(fake)
})

test('red CI is refused, and waived only with a comment', async () => {
  await record([verifiedRun()])
  const red = { statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] }
  const refused = github(red)
  await expect(run(merge(), refused)).rejects.toThrow('a check failed')
  await untouched(refused)
  await expect(run(merge({ waiveCi: true }), github(red))).rejects.toThrow('comment is required')
  const waived = github({ ...red, mergeStateStatus: 'UNSTABLE' })
  await run(merge({ waiveCi: true, comment: 'the CI runner is down' }), waived)
  expect((await cardOf()).outcome).toMatchObject({
    merge: { reason: 'Human approved merge with CI waived' },
    evaluation: { action: 'merge', comment: 'the CI runner is down' }
  })
})

test('a CI waiver belongs to Merge only', async () => {
  await record([verifiedRun()])
  await expect(
    run(merge({ action: 'discard', waiveCi: true, comment: 'x' }), github())
  ).rejects.toThrow('only to merging')
})

test('the policy decides the strategy and whether CI is required', async () => {
  await record([verifiedRun()])
  await mkdir(join(root, '.aerofortress'), { recursive: true })
  await writeFile(
    join(root, '.aerofortress', 'autopilot.toml'),
    'level = "pr"\n[merge]\nstrategy = "rebase"\nrequire_ci = false\n'
  )
  const fake = github({ statusCheckRollup: [] })
  await run(merge(), fake)
  expect(fake.calls).toEqual([`merge 7 --rebase ${VERIFIED}`])
  expect((await cardOf()).outcome).toMatchObject({ merge: { strategy: 'rebase' } })
})

test('an invalid policy refuses the merge', async () => {
  await record([verifiedRun()])
  await mkdir(join(root, '.aerofortress'), { recursive: true })
  await writeFile(
    join(root, '.aerofortress', 'autopilot.toml'),
    'level = "pr"\n[merge]\nstrategy = "yolo"\n'
  )
  const fake = github()
  await expect(run(merge(), fake)).rejects.toThrow('policy is invalid')
  await untouched(fake)
})

test('the inbox decision merges, logs the choice and leaves nothing pending', async () => {
  await record([verifiedRun()])
  const fake = github({ isDraft: true, mergeStateStatus: 'DRAFT', mergeable: 'UNKNOWN' })
  const services: AeroDecisionServices = {
    dataDirectory: data,
    authorize: async (path) => path,
    aeroFortressDirectory: constellation,
    evaluate: async () => {},
    stopRuns: () => {},
    readSnapshot: async () => {
      throw new Error('credit is not under test')
    },
    openExternalGitHub: open(fake)
  }
  const entry = await decideAeroInboxItem(services, root, { kind: 'external_delivery', ...merge() })
  expect(entry).toMatchObject({
    kind: 'delivery',
    ref: `work/${delivered}/external`,
    choice: 'merge'
  })
  expect(entry.status).toBeUndefined()
  expect(fake.calls).toEqual(['ready', `merge 7 --merge ${VERIFIED}`])
  expect((await cardOf()).column).toBe('done')
  expect(await readAeroDecisionLog(data)).toHaveLength(1)
})

test('a merged card cannot be merged again', async () => {
  await record([verifiedRun()])
  await run(merge(), github())
  await expect(run(merge(), github())).rejects.toThrow('already')
})

test('a quarantined workspace or an unreadable ledger refuses before GitHub is touched', async () => {
  await record([verifiedRun()])
  await writeFile(
    join(constellation, 'autopilot-quarantine.json'),
    JSON.stringify({ ws1: 'dirty repo' })
  )
  const quarantined = github()
  await expect(run(merge(), quarantined)).rejects.toThrow(
    'quarantined in AeroFortress (dirty repo)'
  )
  await untouched(quarantined)
  await rm(join(constellation, 'autopilot-quarantine.json'))
  await writeFile(join(constellation, 'autopilot-merges.json'), '{broken')
  const blind = github()
  await expect(run(merge(), blind)).rejects.toThrow('nothing is merged blind')
  await untouched(blind)
})
