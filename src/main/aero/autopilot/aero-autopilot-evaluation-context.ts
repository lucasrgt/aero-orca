import { join, isAbsolute } from 'node:path'
import { lstat, realpath } from 'node:fs/promises'
import { z } from 'zod'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { aeroTomlToJson } from '../../../shared/aero/aero-kanban-view'
import { aeroAutopilotCardFingerprint } from './aero-autopilot-approval'
import { readAeroAutopilotRunReceipt } from './aero-autopilot-run-store'
import { readAeroAutopilotRemote } from './aero-autopilot-delivery'
import { readGuardedFile } from '../aero-workspace-files'
import { takeAeroAutopilotSnapshot, assertAeroAutopilotSnapshot } from './aero-autopilot-snapshot'
import { userConfigPath } from '../../../cli/aero/aero-nya-judge-config'
import { readAeroEvaluationRecord } from './aero-autopilot-evaluation-record'
import { homedir } from 'node:os'

const sha = z.string().regex(/^[a-f0-9]{40}$/)
const Receipt = z.object({
  id: z.uuid(),
  source: z.string(),
  board: z.string(),
  card: z.string(),
  pr: z.string(),
  repository: z.string(),
  branch: z.string().regex(/^autopilot\/[a-z0-9-]+-[a-f0-9]{8}$/),
  base_sha: sha,
  base_branch: z.string().min(1),
  policy_text: z.string(),
  approval: z.object({ fingerprint: z.string() }),
  verification: z.object({
    verified_sha: sha,
    base_sha: sha,
    fully_proven: z.boolean(),
    verification_passed: z.boolean()
  })
})
export async function prepareAeroAutopilotEvaluation(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  dataDirectory: string
) {
  const requested = z
    .strictObject({
      path: z.string().refine(isAbsolute),
      board: z.string(),
      card: z.string(),
      id: z.uuid(),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      action: z.enum(['merge', 'request_changes', 'discard', 'resume']),
      comment: z.string().trim().max(4000),
      waiveCi: z.boolean()
    })
    .parse(given)
  const source = await authorize(await resolveAeroKanbanRoot(await authorize(requested.path)))
  const store = createAeroKanbanStore(source),
    stem = slugifyAeroKanban(requested.board)
  const root = join(await realpath(dataDirectory), 'aero-autopilot'),
    directory = join(root, requested.id)
  if ((await realpath(directory)) !== directory || (await realpath(root)) !== root) {
    throw new Error('Evaluation refused changed private run data')
  }
  const snapshot = await takeAeroAutopilotSnapshot(source, [
    store.boardPath(stem),
    join(directory, 'run.json'),
    userConfigPath(),
    join(homedir(), '.gitconfig')
  ])
  const saved = await readAeroEvaluationRecord(dataDirectory, requested.id)
  const resuming = requested.action === 'resume'
  if (resuming && (!saved || saved.state === 'refused')) {
    throw new Error('There is no unsettled evaluation to resume')
  }
  const choice = resuming ? saved!.intent : requested
  if (choice.action === 'resume') {
    throw new Error('Invalid saved evaluation action')
  }
  const input = {
    ...requested,
    action: choice.action,
    comment: choice.comment,
    waiveCi: choice.waiveCi
  }
  if ((input.action === 'request_changes' || input.waiveCi) && !input.comment) {
    throw new Error('A comment is required for changes or a CI waiver')
  }
  if (input.action !== 'merge' && input.waiveCi) {
    throw new Error('CI waivers apply only to merging')
  }
  const doc = await store.read(stem),
    card = doc && readTables(doc.tree, 'card').find((c) => readString(c, 'id') === input.card)
  const run = card?.autopilot_run,
    outcome = card && readStoredAeroOutcome(card)
  if (
    !card ||
    !isAeroTomlTable(run) ||
    readString(run, 'id') !== input.id ||
    readString(run, 'state') !== 'review' ||
    !outcome ||
    outcome.evaluation ||
    aeroAutopilotCardFingerprint(card) !== input.fingerprint
  ) {
    throw new Error('The delivery changed or was already evaluated; review the current card')
  }
  const receipt = Receipt.parse(await readAeroAutopilotRunReceipt(dataDirectory, input.id))
  if (
    receipt.source !== source ||
    receipt.board !== stem ||
    receipt.card !== input.card ||
    receipt.pr !== outcome.pr ||
    receipt.branch !== outcome.branch ||
    receipt.verification.verified_sha !== outcome.verified_sha ||
    receipt.base_sha !== outcome.base_sha ||
    receipt.verification.base_sha !== receipt.base_sha
  ) {
    throw new Error('The card has no matching private host verification receipt')
  }
  if (
    saved &&
    (saved.id !== input.id ||
      saved.source !== source ||
      saved.board !== stem ||
      saved.card !== input.card ||
      saved.intent.pr !== receipt.pr ||
      saved.intent.sha !== receipt.verification.verified_sha)
  ) {
    throw new Error('The saved evaluation belongs to another delivery')
  }
  const taskChanged = receipt.approval.fingerprint !== input.fingerprint
  const remote = await readAeroAutopilotRemote(source)
  if (remote.repository !== receipt.repository) {
    throw new Error('Origin no longer names the verified GitHub repository')
  }
  const prefix = `https://github.com/${receipt.repository}/pull/`
  const number = receipt.pr.startsWith(prefix) ? receipt.pr.slice(prefix.length) : ''
  if (!/^[1-9][0-9]*$/.test(number)) {
    throw new Error('The delivery has an invalid pull request URL')
  }
  const current = await readGuardedFile(source, join(source, '.aerofortress', 'autopilot.toml'))
  const policy = parseAeroAutopilotPolicy(receipt.policy_text)
  if (
    !resuming &&
    (current.status !== 'read' ||
      !parseAeroAutopilotPolicy(current.text).valid ||
      !policy.valid ||
      !['pr', 'merge', 'deploy'].includes(parseAeroAutopilotPolicy(current.text).level) ||
      policy.policy.base_branch !== receipt.base_branch ||
      (!resuming &&
        input.action === 'merge' &&
        JSON.stringify(parseAeroAutopilotPolicy(current.text).policy) !==
          JSON.stringify(policy.policy)))
  ) {
    throw new Error('Evaluation requires a valid current policy and the captured run policy')
  }
  if (
    !resuming &&
    input.action === 'merge' &&
    (!outcome.fully_proven ||
      !receipt.verification.fully_proven ||
      !receipt.verification.verification_passed ||
      receipt.approval.fingerprint !== input.fingerprint)
  ) {
    throw new Error('Merging requires complete host proof for this exact approved card')
  }
  const cardText = JSON.stringify(aeroTomlToJson(card))
  return {
    input,
    resuming,
    taskChanged,
    saved,
    source,
    store,
    stem,
    card,
    run,
    outcome,
    receipt,
    remote,
    number,
    root,
    directory,
    policy: policy.policy,
    cardText,
    assertCurrent: () => assertAeroAutopilotSnapshot(snapshot),
    assertInitial: async () => {
      await assertAeroAutopilotSnapshot(snapshot)
      if (
        JSON.stringify(await readAeroEvaluationRecord(dataDirectory, input.id)) !==
        JSON.stringify(saved)
      ) {
        throw new Error('The saved evaluation changed before authorization completed')
      }
    },
    assertIdle: async () => {
      const exists = await lstat(join(root, 'active.lock')).then(
        () => true,
        (error: unknown) => {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return false
          }
          throw error
        }
      )
      if (exists) {
        throw new Error('Finish or recover the active Autopilot run before evaluating a delivery')
      }
    }
  }
}
export type AeroAutopilotEvaluationContext = Awaited<
  ReturnType<typeof prepareAeroAutopilotEvaluation>
>
