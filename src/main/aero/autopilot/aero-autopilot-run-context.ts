import { prepareAeroAutonomyAdmission } from '../autonomy/aero-autonomy-runtime'
import { assertAeroSpendAllowed } from '../autonomy/aero-spend-ledger'
import { aeroPolicyChange } from '../autonomy/aero-policy-pins'
import { runProcess } from '@orca/process-host'
import { hostname } from 'node:os'
import { resolveCliCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import {
  readString,
  readStrings,
  readTables,
  setKnownKey
} from '../../../shared/aero/aero-kanban-tables'
import { aeroRunEffort } from '../../../shared/aero/aero-autopilot-effort'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { parseAeroKanbanRef, slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { isAeroTomlTable, type AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { hasActiveAeroAutopilotRun } from '../../../shared/aero/aero-autopilot-run'
import { readAeroAutopilotPolicyFile } from '../data-store/aero-data-location'
import { aeroAutopilotJudgeMoney, aeroAutopilotSpendTarget } from './aero-autopilot-judge-spend'
import {
  assertAeroAutopilotRunnable,
  aeroAutopilotCardFingerprint,
  parseAeroAutopilotRunInput
} from './aero-autopilot-approval'
import { aeroAutopilotGitEnvironment, runAeroAutopilotGit } from './aero-autopilot-git'
import { readAeroAutopilotRemote, readAeroAutopilotRemoteRef } from './aero-autopilot-delivery'
import { createAeroAutopilotRunStore } from './aero-autopilot-run-store'
import { aeroOutcomeToTable, type AeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { moveAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'

/** What the dispatcher adds to a run nobody approved by hand; never reachable over IPC. */
export type AeroAutomaticRun = {
  /** `merge` lets a fully proven delivery merge by itself. */
  levelCap: 'pr' | 'merge'
  /** Runs every gate again on the reading just taken, before the run exists. */
  assertStart: () => Promise<void>
  /** Runs them once more when the agent is about to spend, with the time left and what it will read. */
  assertSpend: (minutesLeft: number, attachmentHashes: string[]) => Promise<void>
  /** Refuses as soon as automatic runs are switched off for the project. */
  assertEnabled: () => Promise<void>
}

export async function aeroAutopilotDependenciesDone(
  store: Pick<ReturnType<typeof createAeroKanbanStore>, 'read'>,
  card: AeroTomlTable
): Promise<boolean> {
  for (const reference of readStrings(card, 'blocked_by')) {
    const dependency = parseAeroKanbanRef(reference)
    const upstream = dependency && (await store.read(dependency.board))
    if (
      !dependency ||
      !upstream ||
      !readTables(upstream.tree, 'card').some(
        (entry) =>
          readString(entry, 'id') === dependency.card && readString(entry, 'column') === 'done'
      )
    ) {
      return false
    }
  }
  return true
}

function assertCardCanRun(card: AeroTomlTable): void {
  if (hasActiveAeroAutopilotRun(card)) {
    throw new Error('This card already has an active or interrupted Autopilot run')
  }
  if (
    isAeroTomlTable(card.autopilot_run) &&
    ['review', 'merged', 'discarded'].includes(readString(card.autopilot_run, 'state'))
  ) {
    throw new Error('Review the existing Autopilot delivery before approving another run')
  }
}

export async function prepareAeroAutopilotRun(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  dataDirectory: string,
  automatic?: AeroAutomaticRun
) {
  const input = parseAeroAutopilotRunInput(given)
  const source = await authorize(await resolveAeroKanbanRoot(await authorize(input.path)))
  const store = createAeroKanbanStore(source)
  const stem = slugifyAeroKanban(input.board)
  const cardOf = (tree: AeroTomlTable) =>
    readTables(tree, 'card').find((entry) => readString(entry, 'id') === input.card)
  const document = await store.read(stem)
  const card = document && cardOf(document.tree)
  if (!card || aeroAutopilotCardFingerprint(card) !== input.fingerprint) {
    throw new Error('The card changed; review it again before approving a run')
  }
  assertCardCanRun(card)
  const reading = await readAeroAutopilotPolicyFile(source)
  if (reading.status !== 'read') {
    throw new Error('Autopilot requires a readable repository policy')
  }
  if (aeroPolicyChange(source, reading.text)) {
    throw new Error('The project policy changed; review it in the Autonomy controls first')
  }
  const policy = assertAeroAutopilotRunnable(card, reading.text)
  if (stem !== slugifyAeroKanban(policy.board) || !policy.sources.includes('kanban')) {
    throw new Error('This board is not enabled by the repository Autopilot policy')
  }
  const admission = await prepareAeroAutonomyAdmission(source, policy.level)
  // The watcher and every phase before publishing ask this.
  const autonomy = automatic
    ? {
        ...admission,
        assertAllowed: async () => {
          await automatic.assertEnabled()
          return admission.assertAllowed()
        }
      }
    : admission
  const spendTarget = aeroAutopilotSpendTarget(source, stem, input.card)
  await assertAeroSpendAllowed(dataDirectory, spendTarget)
  if (!(await aeroAutopilotDependenciesDone(store, card))) {
    throw new Error('Resolve the card dependencies before running Autopilot')
  }
  await runAeroAutopilotGit(source, ['check-ref-format', `refs/heads/${policy.base_branch}`])
  const remote = await readAeroAutopilotRemote(source)
  const base = await readAeroAutopilotRemoteRef(
    source,
    remote.pushUrl,
    `refs/heads/${policy.base_branch}`
  )
  if (!base) {
    throw new Error('The Autopilot base branch does not exist on origin')
  }
  await automatic?.assertStart()
  const slot = await createAeroAutopilotRunStore(dataDirectory, source)
  const effort = aeroRunEffort(
    readString(card, 'effort'),
    isAeroTomlTable(card.readiness) ? readString(card.readiness, 'risk') : ''
  )
  const branch = `autopilot/${slugifyAeroKanban(input.card).slice(0, 100)}-${slot.id.slice(0, 8)}`
  const startedAt = new Date().toISOString()
  const record: AeroTomlTable = {
    id: slot.id,
    state: 'starting',
    fingerprint: input.fingerprint,
    note: input.note,
    reason: '',
    pr: '',
    started_at: startedAt,
    max_minutes: BigInt(input.maxMinutes),
    max_budget_usd: input.maxBudgetUsd,
    owner_pid: BigInt(process.pid),
    owner_host: hostname(),
    via: automatic ? 'autopilot' : 'app',
    level_cap: automatic?.levelCap ?? 'pr'
  }
  const update = async (
    state: string,
    reason = '',
    pr = '',
    requireCurrent = true,
    outcome?: AeroOutcome
  ) => {
    await store.transact({ required: [stem] }, (boards) => {
      const board = boards.get(stem)
      const current = board && cardOf(board.tree)
      if (
        !board ||
        !current ||
        (state !== 'starting' &&
          (!isAeroTomlTable(current.autopilot_run) ||
            readString(current.autopilot_run, 'id') !== slot.id))
      ) {
        if (requireCurrent) {
          throw new Error('The approved Autopilot run was removed or replaced')
        }
        return { changed: [], result: null }
      }
      if (requireCurrent && aeroAutopilotCardFingerprint(current) !== input.fingerprint) {
        throw new Error('The approved card changed; Autopilot stopped')
      }
      if (state === 'starting') {
        // Another window or machine may have started or delivered this card since it was read.
        assertCardCanRun(current)
      }
      const approved = current.autopilot_run
      if (
        requireCurrent &&
        state !== 'starting' &&
        isAeroTomlTable(approved) &&
        Object.entries(record).some(
          ([key, value]) => !['state', 'reason', 'pr'].includes(key) && approved[key] !== value
        )
      ) {
        throw new Error('The Autopilot approval changed; review the card again')
      }
      setKnownKey(
        current,
        'autopilot_run',
        { ...record, state, reason, pr },
        aeroKanbanKeyOrder('card')
      )
      if (outcome) {
        const stamp = new Date().toISOString()
        setKnownKey(
          current,
          'outcome',
          aeroOutcomeToTable(outcome, stamp),
          aeroKanbanKeyOrder('card')
        )
        moveAeroKanbanCard(board, input.card, { column: 'review' }, stamp)
      }
      return { changed: [stem], result: null }
    })
  }
  const initialReceipt = {
    source,
    board: stem,
    card: input.card,
    state: 'starting',
    branch,
    base_sha: base,
    base_branch: policy.base_branch,
    policy_text: reading.text,
    started_at: startedAt,
    approval: input,
    effort: effort.effort,
    effort_source: effort.source,
    // The private receipt, not the card, is what an automatic merge trusts.
    automatic: automatic !== undefined,
    level_cap: automatic?.levelCap ?? 'pr',
    autonomy: {
      account_key: autonomy.accountKey,
      account: autonomy.binding,
      ceiling_pct: autonomy.ceiling,
      reset_at: autonomy.resetsAt
    },
    repository: remote.repository,
    push_url: remote.pushUrl
  }
  try {
    await update('starting')
    await slot.arm()
    await slot.write(initialReceipt)
  } catch (error) {
    await slot.release()
    throw error
  }
  const assertPolicy = async () => {
    const current = await readAeroAutopilotPolicyFile(source)
    if (current.status !== 'read' || current.text !== reading.text) {
      throw new Error('The approved repository policy changed; Autopilot stopped')
    }
  }
  return {
    input,
    dataDirectory,
    spendTarget,
    judgeMoney: aeroAutopilotJudgeMoney(dataDirectory, spendTarget),
    automatic,
    autonomy,
    initialReceipt,
    source,
    store,
    stem,
    card,
    policy,
    policyText: reading.text,
    remote,
    base,
    branch,
    effort,
    startedAt,
    slot,
    update,
    assertPolicy
  }
}

/** User identity is read once; only the disposable clone receives the local copy. */
export async function copyAeroAutopilotGitIdentity(source: string, seed: string) {
  const env = aeroAutopilotGitEnvironment()
  delete env.GIT_CONFIG_GLOBAL
  for (const field of ['user.name', 'user.email']) {
    const result = await runProcess({
      program: await resolveCliCommandAsync('git'),
      args: ['-C', source, 'config', '--get', field],
      env,
      timeoutMs: 30_000,
      maxOutputBytes: 4096
    })
    const value = result.stdout.trim()
    if (
      result.code !== 0 ||
      result.timedOut ||
      result.outputTruncated ||
      !value ||
      /[\r\n]/.test(value)
    ) {
      throw new Error(`Configure your Git ${field} before running Autopilot`)
    }
    await runAeroAutopilotGit(seed, ['config', '--local', field, value])
  }
}
