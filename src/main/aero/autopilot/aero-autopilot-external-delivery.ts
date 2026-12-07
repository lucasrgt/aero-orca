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
  discardAeroKanbanDelivery,
  requestChangesAeroKanbanDelivery,
  type AeroExternalDeliveryAction
} from '../../../shared/aero/aero-kanban-external-delivery'
import { resolveAeroKanbanLanes } from '../../../shared/aero/aero-kanban-lanes'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { AeroKanbanError, readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { readAeroAutopilotRemote } from './aero-autopilot-delivery'
import {
  aeroEvaluationGitHub,
  readAeroEvaluationPullRequest
} from './aero-autopilot-evaluation-github'

const Input = z.strictObject({
  path: z.string().refine(isAbsolute),
  board: z.string().min(1).max(512),
  card: z.string().min(1).max(512),
  pr: z.string().min(1).max(2048),
  action: z.enum(['request_changes', 'discard']),
  comment: z.string().trim().max(4000)
})
export type AeroExternalDeliveryInput = z.input<typeof Input>

/** The slice of GitHub a delivery evaluation needs; tests pass a fake, the app uses `gh`. */
export type AeroExternalDeliveryGitHub = {
  repository: string
  read: (number: string) => Promise<{ url: string; state: string; headRefName: string }>
  close: (number: string, comment: string) => Promise<void>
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
 * A human's Request changes or Discard of a PR AeroFortress delivered (autopilot_eval.rs `evaluate`).
 * Orca holds no run ledger for it, so the commit AeroFortress verified cannot be proven here and Merge
 * is not offered: `outcome.verified_sha` is a card field any writer of the board can forge, and a
 * merge must never trust it. Closing a PR needs no such proof: GitHub must name the very PR the card
 * does, in this repository, on the branch the delivery recorded, and not already merged.
 */
export async function evaluateAeroExternalDelivery(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  openGitHub: (root: string) => Promise<AeroExternalDeliveryGitHub> = openAeroExternalDeliveryGitHub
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
  const stamp = aeroKanbanTimestamp(new Date())
  await store.transact({ required: [stem] }, (boards) => {
    const current = boards.get(stem)
    const stored =
      current && readTables(current.tree, 'card').find((c) => readString(c, 'id') === input.card)
    if (!current || !stored || readStoredAeroOutcome(stored)?.pr !== input.pr) {
      throw new AeroKanbanError(
        'The card changed after its pull request was closed; refresh the inbox'
      )
    }
    if (input.action === 'request_changes') {
      requestChangesAeroKanbanDelivery(current, input.card, input.comment, 'app', stamp)
    } else {
      discardAeroKanbanDelivery(current, input.card, input.comment, 'app', stamp)
    }
    return { changed: [stem], result: undefined }
  })
}
