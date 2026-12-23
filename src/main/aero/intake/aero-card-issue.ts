import { createHash } from 'node:crypto'
import { z } from 'zod'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { withAeroIssueClaim } from '../../../cli/aero/aero-knowledge-lock'
import { holdsAeroSecret } from '../../../shared/aero/aero-crash-redaction'
import { withoutHiddenAeroText } from '../../../shared/aero/aero-facts'
import {
  hasUnsettledAeroAutopilotRun,
  hasActiveAeroAutopilotRun
} from '../../../shared/aero/aero-autopilot-run'
import { findAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'
import {
  aeroKanbanTimestamp,
  slugifyAeroKanban
} from '../../../shared/aero/aero-kanban-identifiers'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { readString, setKnownKey } from '../../../shared/aero/aero-kanban-tables'
import {
  aeroCreatedIssueNumber,
  aeroIssueReference,
  aeroIssueText,
  hasAeroCardIssue,
  type AeroCreatedIssue,
  type AeroIssueDraft
} from '../../../shared/aero/intake/aero-card-issue'
import { aeroIssueMarker } from '../../../shared/aero/intake/aero-intake-signals'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readAeroAutopilotRemote } from '../autopilot/aero-autopilot-delivery'
import { aeroEvaluationGitHub } from '../autopilot/aero-autopilot-evaluation-github'
import { reserveAeroAutopilotStart } from '../autopilot/aero-autopilot-run-control'
import { redactTelegramMarkdown } from '../phone/aero-telegram-redaction'
import { isAeroRunInTheWay } from './aero-intake-view'
import { aeroUnconfirmedIssue } from './aero-issue-unconfirmed'

const OWN_ISSUES_PER_READ = 100
const MAX_ISSUES_BYTES = 40 * 1024 * 1024

const OwnIssues = lazyZodSchema(() =>
  z.array(z.object({ number: z.number().int().positive(), body: z.string().nullish() }))
)

export type AeroCardIssueServices = {
  dataDirectory: string
  now: () => number
  readRepository: (root: string) => Promise<string>
  github: typeof aeroEvaluationGitHub
}
export const aeroCardIssueServices = (dataDirectory: string): AeroCardIssueServices => ({
  dataDirectory,
  now: Date.now,
  readRepository: async (root) => (await readAeroAutopilotRemote(root)).repository,
  github: aeroEvaluationGitHub
})

type Target = { board: string; card: string }

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const holdsCredential = (text: string) =>
  holdsAeroSecret(text) || redactTelegramMarkdown(text) !== text

async function prepare(services: AeroCardIssueServices, root: string, target: Target) {
  const board = slugifyAeroKanban(target.board)
  const document = await createAeroKanbanStore(root).read(board)
  const card = document && findAeroKanbanCard(document, target.card)
  if (!card) {
    throw new Error('That card is gone; refresh the board')
  }
  if (
    hasAeroCardIssue({
      desc: readString(card, 'desc'),
      source: readString(card, 'suggestion_source')
    })
  ) {
    throw new Error('This card already has a GitHub issue')
  }
  if (hasUnsettledAeroAutopilotRun(card)) {
    throw new Error(
      hasActiveAeroAutopilotRun(card)
        ? 'Wait for the run of this card to end before creating an issue from it'
        : 'Evaluate the delivery of this card before creating an issue from it'
    )
  }
  const repository = await services.readRepository(root)
  // The same for every try, so an issue that was created is found again whatever happened after it.
  const reference = `aero-card-${sha256([repository.toLowerCase(), board, target.card]).slice(0, 20)}`
  const written = { title: readString(card, 'title'), desc: readString(card, 'desc') }
  const text = aeroIssueText(written, reference)
  const raw = `${written.title}\n${written.desc}`
  const draft: AeroIssueDraft = {
    repository,
    ...text,
    digest: sha256([repository, text.title, text.body]),
    // A hidden character inside a key, or the space put after an `@`, would keep it from being recognized.
    secret: [raw, withoutHiddenAeroText(raw), `${text.title}\n${text.body}`].some(holdsCredential)
  }
  return { board, reference, draft }
}

/** The text of the issue a click would create. Reads only this computer. */
export const readAeroIssueDraft = async (
  services: AeroCardIssueServices,
  root: string,
  target: Target
): Promise<AeroIssueDraft> => (await prepare(services, root, target)).draft

/** The issue an earlier try created. The list has the newest ones at once, the search all older ones. */
async function findCreated(
  { github }: AeroCardIssueServices,
  root: string,
  repository: string,
  reference: string
): Promise<number | undefined> {
  const read = async (...filters: string[]) =>
    OwnIssues.parse(
      JSON.parse(
        await github(
          root,
          repository,
          [
            'issue',
            'list',
            '--author=@me',
            '--state=all',
            '--json=number,body',
            `--limit=${OWN_ISSUES_PER_READ}`,
            ...filters
          ],
          { maxOutputBytes: MAX_ISSUES_BYTES }
        )
      )
    )
  const lists = await Promise.all([read(), read(`--search=${reference} in:body`)])
  return lists.flat().find(({ body }) => aeroIssueReference(body ?? '') === reference)?.number
}

/** The same mark as AeroFortress, so neither app makes the issue a second card. */
async function markCard(root: string, board: string, card: string, marker: string, now: number) {
  await createAeroKanbanStore(root).transact({ required: [board] }, (boards) => {
    const document = boards.get(board)
    const current = document && findAeroKanbanCard(document, card)
    if (!current) {
      throw new Error('the card is gone')
    }
    const desc = readString(current, 'desc')
    if (desc.includes(marker)) {
      return { changed: [], result: undefined }
    }
    const order = aeroKanbanKeyOrder('card')
    setKnownKey(current, 'desc', `${marker}\n${desc}`, order)
    setKnownKey(current, 'touched', aeroKanbanTimestamp(new Date(now)), order)
    return { changed: [board], result: undefined }
  })
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Publishes a card as a GitHub issue. Only the owner's click on the text `digest` names reaches this:
 * it is no tool, no inbox decision and no phone button.
 */
export async function createAeroCardIssue(
  services: AeroCardIssueServices,
  root: string,
  target: Target & { digest: string }
): Promise<AeroCreatedIssue> {
  const { reference } = await prepare(services, root, target)
  return withAeroIssueClaim(root, reference, async (directory) => {
    if (await isAeroRunInTheWay(services.dataDirectory)) {
      throw new Error('A run is in progress; create the issue when it ends')
    }
    // A run fails when its board changes under it, and marking the card changes the board.
    const release = reserveAeroAutopilotStart()
    try {
      return await create(services, root, target, { reference, directory })
    } finally {
      release()
    }
  })
}

async function create(
  services: AeroCardIssueServices,
  root: string,
  target: Target & { digest: string },
  claim: { reference: string; directory: string }
): Promise<AeroCreatedIssue> {
  // Read again: whoever held the claim before may have marked the card.
  const { board, reference, draft } = await prepare(services, root, target)
  const { repository, title, body } = draft
  if (draft.digest !== target.digest || reference !== claim.reference) {
    throw new Error('The card or its repository changed; read the issue again before creating it')
  }
  if (draft.secret) {
    throw new Error('The card seems to hold a password, key or token, so no issue was created')
  }
  const unconfirmed = aeroUnconfirmedIssue(claim.directory, reference, services.now)
  let number = await findCreated(services, root, repository, reference)
  const existed = number !== undefined
  if (number === undefined) {
    if (await unconfirmed.mayLand()) {
      throw new Error('GitHub did not confirm the last try; wait a few minutes and try again')
    }
    // Saved first: whatever goes wrong from here on, also in this app, the request may have arrived.
    await unconfirmed.sending()
    try {
      number = aeroCreatedIssueNumber(
        await services.github(
          root,
          repository,
          ['issue', 'create', `--title=${title}`, '--body-file=-'],
          { input: body }
        )
      )
      if (number === undefined) {
        throw new Error('GitHub did not name the new issue')
      }
    } catch (error) {
      await unconfirmed.failed().catch(() => undefined)
      throw new Error(
        `GitHub did not confirm the issue. Trying again first looks for it, so none is created twice. ${message(error)}`,
        { cause: error }
      )
    }
  }
  const url = `https://github.com/${repository}/issues/${number}`
  await markCard(
    root,
    board,
    target.card,
    aeroIssueMarker(repository, number),
    services.now()
  ).catch((error: unknown) => {
    throw new Error(
      `The issue exists (${url}), but the card could not be marked: ${message(error)}. Create it again to mark the card; no second issue is made.`,
      { cause: error }
    )
  })
  await unconfirmed.settled().catch(() => undefined)
  return { repository, number, url, existed }
}
