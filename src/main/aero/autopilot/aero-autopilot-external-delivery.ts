import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import {
  slugifyAeroKanban,
  aeroKanbanTimestamp
} from '../../../shared/aero/aero-kanban-identifiers'
import {
  aeroExternalDeliveryRefusal,
  cleanAeroExternalDeliveryComment,
  AERO_MERGE_QUEUED_REFUSAL,
  discardAeroKanbanDelivery,
  mergeAeroKanbanDelivery,
  requestChangesAeroKanbanDelivery,
  type AeroExternalDeliveryAction,
  type AeroExternalMergeResult
} from '../../../shared/aero/aero-kanban-external-delivery'
import { resolveAeroKanbanLanes } from '../../../shared/aero/aero-kanban-lanes'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { AeroKanbanError, readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import {
  absentAeroAutopilotReading,
  parseAeroAutopilotPolicy
} from '../../../shared/aero/aero-autopilot-policy'
import { readAeroAutopilotPolicyFile } from '../data-store/aero-data-location'
import { readAeroAutopilotRemote } from './aero-autopilot-delivery'
import {
  aeroEvaluationGitHub,
  readAeroEvaluationPullRequest,
  type AeroEvaluationPullRequest
} from './aero-autopilot-evaluation-github'
import { mergeAeroExternalDelivery } from './aero-autopilot-external-merge'
import { readAeroFortressVerifiedDelivery } from './aero-autopilot-external-records'

const Input = z.strictObject({
  path: z.string().refine(isAbsolute),
  board: z.string().min(1).max(512),
  card: z.string().min(1).max(512),
  pr: z.string().min(1).max(2048),
  action: z.enum(['request_changes', 'discard', 'merge']),
  comment: z.string().trim().max(4000),
  /** Merge only: the human accepts a PR whose checks are not green (or not reported). */
  waiveCi: z.boolean().optional()
})
export type AeroExternalDeliveryInput = z.input<typeof Input>

/** The slice of GitHub a delivery evaluation needs; tests pass a fake, the app uses `gh`. */
export type AeroExternalDeliveryGitHub = {
  repository: string
  read: (number: string) => Promise<{ url: string; state: string; headRefName: string }>
  close: (number: string, comment: string) => Promise<void>
  /** What Merge needs on top; absent where GitHub cannot merge (then Merge is refused). */
  merge?: {
    view: (number: string) => Promise<AeroEvaluationPullRequest>
    /** `gh pr ready`, or `--undo` to put the PR back as a draft. */
    ready: (number: string, undo: boolean) => Promise<void>
    /** `gh pr merge --<strategy> --match-head-commit <sha>`. */
    run: (number: string, strategy: string, sha: string) => Promise<void>
  }
}

/** Where AeroFortress keeps its personal records, and how long GitHub gets to say a PR is mergeable. */
export type AeroExternalDeliveryOptions = {
  constellationDirectory?: string
  sleep?: (ms: number) => Promise<void>
}

export async function openAeroExternalDeliveryGitHub(
  root: string
): Promise<AeroExternalDeliveryGitHub> {
  const { repository } = await readAeroAutopilotRemote(root)
  return {
    repository,
    read: (number) => readAeroEvaluationPullRequest(root, repository, number),
    close: async (number, comment) => {
      await aeroEvaluationGitHub(root, repository, ['pr', 'close', number, '--comment', comment])
    },
    merge: {
      view: (number) => readAeroEvaluationPullRequest(root, repository, number),
      ready: async (number, undo) => {
        await aeroEvaluationGitHub(root, repository, [
          'pr',
          'ready',
          number,
          ...(undo ? ['--undo'] : [])
        ])
      },
      run: async (number, strategy, sha) => {
        await aeroEvaluationGitHub(root, repository, [
          'pr',
          'merge',
          number,
          `--${strategy}`,
          '--match-head-commit',
          sha
        ])
      }
    }
  }
}

const said = (action: AeroExternalDeliveryAction, comment: string) =>
  action === 'request_changes'
    ? `Changes requested: ${comment}`
    : comment === ''
      ? 'Discarded from Orca.'
      : `Discarded from Orca: ${comment}`

/**
 * A human's Merge, Request changes or Discard of a PR AeroFortress delivered (autopilot_eval.rs
 * `evaluate`). Orca holds no run ledger for it, so Merge takes the commit AeroFortress verified ONLY
 * from AeroFortress's own personal records (`readAeroFortressVerifiedDelivery`): `outcome.verified_sha`
 * is a card field any writer of the board can forge, and a merge must never trust it. Closing a PR needs
 * no such proof: GitHub must name the very PR the card does, in this repository, on the branch the
 * delivery recorded, and not already merged.
 */
export async function evaluateAeroExternalDelivery(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  openGitHub: (
    root: string
  ) => Promise<AeroExternalDeliveryGitHub> = openAeroExternalDeliveryGitHub,
  options: AeroExternalDeliveryOptions = {}
): Promise<void> {
  const input = Input.parse(given)
  const root = await authorize(await resolveAeroKanbanRoot(await authorize(input.path)))
  const store = createAeroKanbanStore(root)
  const stem = slugifyAeroKanban(input.board)
  const board = await store.read(stem)
  const card =
    board && readTables(board.tree, 'card').find((c) => readString(c, 'id') === input.card)
  const outcome = card && readStoredAeroOutcome(card)
  if (!board || !card || !outcome) {
    throw new AeroKanbanError('The delivery is gone; refresh the inbox')
  }
  // before any GitHub call: an empty Request changes comment must touch nothing
  cleanAeroExternalDeliveryComment(input.comment, input.action)
  const waiveCi = input.waiveCi === true
  if (waiveCi && input.action !== 'merge') {
    throw new AeroKanbanError('CI waivers apply only to merging')
  }
  if (waiveCi && input.comment === '') {
    throw new AeroKanbanError('a comment is required to waive CI')
  }
  const refusal = aeroExternalDeliveryRefusal(card)
  if (refusal !== undefined) {
    throw new AeroKanbanError(`This delivery cannot be evaluated: ${refusal}`)
  }
  if (card.autopilot_run !== undefined) {
    throw new AeroKanbanError('An Orca run owns this card; evaluate its own delivery instead')
  }
  const columns = readTables(board.tree, 'column').map((column) => ({
    id: readString(column, 'id'),
    title: readString(column, 'title')
  }))
  if (
    outcome.pr !== input.pr ||
    resolveAeroKanbanLanes(columns)?.review !== readString(card, 'column')
  ) {
    throw new AeroKanbanError('The card was delivered again or left evaluation; refresh the inbox')
  }
  // AeroFortress's own records, before any GitHub call: no record or a forged copy touches nothing
  const verified =
    input.action === 'merge'
      ? await readVerifiedDelivery(options.constellationDirectory, {
          card: input.card,
          pr: outcome.pr,
          branch: outcome.branch,
          cardVerifiedSha: outcome.verified_sha
        })
      : undefined
  const github = await openGitHub(root)
  if (outcome.branch === '') {
    throw new AeroKanbanError(
      'The delivery recorded no branch, so its pull request cannot be matched'
    )
  }
  // GitHub names are case-insensitive; the exact PR URL is still compared with what gh returns
  const prefix = `https://github.com/${github.repository}/pull/`.toLowerCase()
  const number = outcome.pr.toLowerCase().startsWith(prefix) ? outcome.pr.slice(prefix.length) : ''
  if (!/^[1-9][0-9]*$/.test(number)) {
    throw new AeroKanbanError('The delivery names a pull request outside this repository')
  }
  const matches = (pr: { url: string; headRefName: string }) =>
    pr.url === outcome.pr && pr.headRefName === outcome.branch
  let merged: AeroExternalMergeResult | undefined
  if (verified !== undefined) {
    merged = await mergeDelivery(
      github,
      root,
      { number, url: outcome.pr, branch: outcome.branch },
      verified,
      waiveCi,
      options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    )
  } else {
    const pr = await github.read(number)
    if (!matches(pr)) {
      throw new AeroKanbanError('The pull request no longer matches the delivery')
    }
    if (pr.state === 'MERGED') {
      throw new AeroKanbanError('The pull request is already merged, so it cannot be closed')
    }
    if (pr.state === 'OPEN') {
      await github.close(number, said(input.action, input.comment))
      const closed = await github.read(number)
      if (!matches(closed) || closed.state !== 'CLOSED') {
        throw new AeroKanbanError('GitHub did not confirm closure of the delivered pull request')
      }
    }
  }
  const stamp = aeroKanbanTimestamp(new Date())
  await store.transact({ required: [stem] }, (boards) => {
    const current = boards.get(stem)
    const stored =
      current && readTables(current.tree, 'card').find((c) => readString(c, 'id') === input.card)
    if (!current || !stored || readStoredAeroOutcome(stored)?.pr !== input.pr) {
      throw new AeroKanbanError(
        merged
          ? 'The pull request was merged, but the card changed meanwhile; refresh the inbox'
          : 'The card changed after its pull request was closed; refresh the inbox'
      )
    }
    if (merged) {
      mergeAeroKanbanDelivery(current, input.card, input.comment, 'app', stamp, merged)
    } else if (input.action === 'request_changes') {
      requestChangesAeroKanbanDelivery(current, input.card, input.comment, 'app', stamp)
    } else {
      discardAeroKanbanDelivery(current, input.card, input.comment, 'app', stamp)
    }
    return { changed: [stem], result: undefined }
  })
}

async function readVerifiedDelivery(
  constellationDirectory: string | undefined,
  target: Parameters<typeof readAeroFortressVerifiedDelivery>[1]
) {
  if (constellationDirectory === undefined) {
    throw new AeroKanbanError("AeroFortress's records folder is unknown, so Merge is unavailable")
  }
  let verified
  try {
    verified = await readAeroFortressVerifiedDelivery(constellationDirectory, target)
  } catch (error) {
    throw new AeroKanbanError(
      `This delivery cannot be merged: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (verified.queued) {
    throw new AeroKanbanError(`This delivery cannot be evaluated: ${AERO_MERGE_QUEUED_REFUSAL}`)
  }
  return verified
}

/** The merge rule comes from the project's policy: the strategy, the CI rule and the base branch. */
async function mergeDelivery(
  github: AeroExternalDeliveryGitHub,
  root: string,
  pr: { number: string; url: string; branch: string },
  verified: Awaited<ReturnType<typeof readVerifiedDelivery>>,
  waiveCi: boolean,
  sleep: (ms: number) => Promise<void>
): Promise<AeroExternalMergeResult> {
  if (!github.merge) {
    throw new AeroKanbanError('GitHub cannot merge this delivery from here')
  }
  const file = await readAeroAutopilotPolicyFile(root)
  if (file.status === 'skipped') {
    throw new AeroKanbanError(`The Autopilot policy could not be read: ${file.reason}`)
  }
  const reading = file.status === 'read' ? parseAeroAutopilotPolicy(file.text) : undefined
  if (reading && !reading.valid) {
    throw new AeroKanbanError(
      `The Autopilot policy is invalid, so the merge strategy is unknown: ${reading.errors.join('; ')}`
    )
  }
  const { policy } = reading ?? absentAeroAutopilotReading()
  try {
    const mergeCommit = await mergeAeroExternalDelivery(github.merge, {
      ...pr,
      sha: verified.verifiedSha,
      baseBranch: verified.baseBranch ?? policy.base_branch,
      strategy: policy.merge.strategy,
      requireCi: policy.merge.require_ci,
      waiveCi,
      sleep
    })
    return {
      prNumber: Number(pr.number),
      strategy: policy.merge.strategy,
      mergeCommit,
      waiveCi
    }
  } catch (error) {
    throw new AeroKanbanError(error instanceof Error ? error.message : String(error))
  }
}
