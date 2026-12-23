import { readAeroKanbanPanel } from '../aero-kanban-panel'
import { mutateAeroKanbanPanel } from '../aero-kanban-mutation'
import { readAeroEvaluationRecord } from '../autopilot/aero-autopilot-evaluation-record'
import { evaluateAeroExternalDelivery } from '../autopilot/aero-autopilot-external-delivery'
import { forgetAeroDismissedSource, rememberAeroDismissedSource } from '../intake/aero-intake-store'
import { answerAeroSuggestion } from './aero-decision-suggestion'
import { aeroAutonomyRepoKey } from './aero-autonomy-store'
import { appendAeroDecision, settleAeroDecision } from './aero-decision-log'
import { decideAeroCredit } from './aero-decision-credit'
import type { AeroDecisionServices } from './aero-decision-inbox'
import {
  AERO_DECISION_NOTE_MAX,
  AeroDecisionInput,
  type AeroDecisionEntry
} from '../../../shared/aero/aero-decisions'

const label = (text: string) => text.slice(0, AERO_DECISION_NOTE_MAX)
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function findCard(services: AeroDecisionServices, root: string, board: string, card: string) {
  const panel = await readAeroKanbanPanel(root, services.authorize)
  return panel.boards
    .find((candidate) => candidate.stem === board)
    ?.cards.find((candidate) => candidate.id === card)
}

/**
 * Settles one inbox item of `root` (an authorized Kanban root) through the path that already owns it.
 * A delivery, suggestion or answer is logged as pending before its effect and settled after it, so
 * an effect never lands without a record; a damaged log refuses the decision first. Resuming a
 * saved evaluation is the exception: it finishes what the evaluation receipt already recorded, then
 * reports the log.
 */
export async function decideAeroInboxItem(
  services: AeroDecisionServices,
  root: string,
  given: unknown
): Promise<AeroDecisionEntry> {
  const input = AeroDecisionInput.parse(given)
  if (input.kind === 'credit') {
    return decideAeroCredit(services, root, input)
  }
  const repo = aeroAutonomyRepoKey(root)
  const card = await findCard(services, root, input.board, input.card)
  let effect: () => Promise<{ choice: string; comment: string }>
  let record: { ref: string; label?: string; choice: string }
  if (input.kind === 'question') {
    const question = card?.clarifications?.find((candidate) => candidate.id === input.question)
    if (!card || !question || question.answer.trim() !== '') {
      throw new Error('That question is no longer open; refresh the inbox')
    }
    record = {
      ref: `${input.board}/${input.card}#${input.question}`,
      label: label(`${card.title}: ${question.question}`),
      choice: label(input.answer)
    }
    effect = async () => {
      await mutateAeroKanbanPanel(
        {
          path: root,
          tool: 'kanban_card_answer',
          args: {
            board: input.board,
            card: input.card,
            answers: [{ id: input.question, answer: input.answer }]
          }
        },
        services.authorize
      )
      return { choice: record.choice, comment: input.comment }
    }
  } else if (input.kind === 'suggestion') {
    if (!card || !(input.action === 'restore' ? card.dismissed : card.suggested)) {
      throw new Error('That suggestion is no longer open; refresh the inbox')
    }
    if (input.action === 'restore' && card.dismissed?.source !== input.source) {
      throw new Error('That suggestion names another source by now; read it again')
    }
    record = {
      ref: `${input.board}/${input.card}`,
      label: label(card.title),
      choice: input.action
    }
    const source = (card.suggestion ?? card.dismissed)?.source
    effect = async () => {
      if (input.action === 'dismiss' && source) {
        // First, so a dismissed source stays dismissed also when moving its card fails. The no itself
        // never waits for a damaged record: the card stays on the board and still names its source.
        await rememberAeroDismissedSource(services.dataDirectory, root, source).catch(
          (error: unknown) => console.warn('[aero] A dismissed source was not remembered', error)
        )
      }
      // First, so a restored card is never one whose source still counts as refused.
      const forgotten =
        input.action === 'restore' && source
          ? await forgetAeroDismissedSource(services.dataDirectory, root, source)
          : false
      try {
        await answerAeroSuggestion(root, input.board, input.card, input.action, input)
      } catch (error) {
        if (forgotten && source) {
          await rememberAeroDismissedSource(services.dataDirectory, root, source)
        }
        throw error
      }
      return { choice: input.action, comment: input.comment }
    }
  } else if (input.kind === 'external_delivery') {
    record = {
      ref: `${input.board}/${input.card}/external`,
      ...(card ? { label: label(card.title) } : {}),
      choice: input.action
    }
    effect = async () => {
      await evaluateAeroExternalDelivery(
        {
          path: root,
          board: input.board,
          card: input.card,
          pr: input.pr,
          action: input.action,
          comment: input.comment,
          waiveCi: input.waiveCi
        },
        services.authorize,
        services.openExternalGitHub,
        { constellationDirectory: services.aeroFortressDirectory }
      )
      return { choice: input.action, comment: input.comment }
    }
  } else {
    record = {
      ref: `${input.board}/${input.card}/${input.id}`,
      ...(card ? { label: label(card.title) } : {}),
      choice: input.action
    }
    effect = async () => {
      await services.evaluate({
        path: root,
        board: input.board,
        card: input.card,
        id: input.id,
        fingerprint: input.fingerprint,
        action: input.action,
        comment: input.comment,
        waiveCi: input.waiveCi
      })
      // A resumed evaluation finishes the action saved earlier; log that action and its comment.
      const saved =
        input.action === 'resume'
          ? (await readAeroEvaluationRecord(services.dataDirectory, input.id))?.intent
          : undefined
      return { choice: saved?.action ?? input.action, comment: saved?.comment ?? input.comment }
    }
  }
  let pending: AeroDecisionEntry | null = null,
    unlogged: unknown
  try {
    pending = await appendAeroDecision(services.dataDirectory, {
      kind: input.kind === 'external_delivery' ? 'delivery' : input.kind,
      repo,
      ...record,
      comment: input.comment,
      status: 'pending'
    })
  } catch (error) {
    if (input.kind !== 'delivery' || input.action !== 'resume') {
      throw error
    }
    unlogged = error
  }
  let outcome: { choice: string; comment: string }
  try {
    outcome = await effect()
  } catch (error) {
    if (pending) {
      await settleAeroDecision(services.dataDirectory, pending.id, {
        failed: message(error)
      }).catch(() => undefined)
    }
    throw error
  }
  if (!pending) {
    throw new Error(
      `The saved evaluation was resumed, but it could not be logged: ${message(unlogged)}`
    )
  }
  try {
    return await settleAeroDecision(services.dataDirectory, pending.id, outcome)
  } catch (error) {
    throw new Error(
      `The decision was applied, but its log entry still reads as pending: ${message(error)}`,
      { cause: error }
    )
  }
}
