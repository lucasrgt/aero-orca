import type { AeroDecisionInput, AeroPendingDecision } from '../../../shared/aero/aero-decisions'
import { aeroQuestionFor } from '../../../shared/aero/aero-kanban-translation'
import { translate } from '../../host/aero-translate-port'
import { decideAeroInboxItem } from '../autonomy/aero-decision-actions'
import { readAeroDecisionInbox, type AeroDecisionServices } from '../autonomy/aero-decision-inbox'
import type { AeroPhoneCard } from './aero-phone-buttons'
import { aeroPhoneLine, aeroPhoneText } from './aero-phone-text'

const CONFIRM_MS = 5 * 60_000
const SOURCE = 'Decided on Telegram'

export type AeroPhoneProject = { root: string; name: string }
export type AeroPhoneDecisionDeps = {
  services: () => AeroDecisionServices
  /** Judges an answered card again under the project's grant and Stop, as the app does. */
  retriage: (root: string, board: string, card: string) => Promise<unknown>
  language: () => string
}
type Choice = { label: string; done: string; input: AeroDecisionInput; confirm?: string }

/** What the owner saw, without the quota figures that move by themselves. */
const seenState = (item: AeroPendingDecision): string =>
  JSON.stringify(item.kind === 'credit' ? [item.key, item.day] : item)

export function createAeroPhoneDecisions(deps: AeroPhoneDecisionDeps) {
  const applying = new Set<string>()

  async function settle(
    project: AeroPhoneProject,
    item: AeroPendingDecision,
    choice: Choice
  ): Promise<string> {
    const subject = `${project.root}\n${item.key}`
    const title = aeroPhoneLine(describe(project, item).title)
    if (applying.has(subject)) {
      return translate('aero.phone.applying', 'Already being applied: {{title}}', { title })
    }
    applying.add(subject)
    try {
      const { pending } = await readAeroDecisionInbox(deps.services(), project.root)
      const current = pending.find((candidate) => candidate.key === item.key)
      if (!current || seenState(current) !== seenState(item)) {
        return translate(
          'aero.phone.changed',
          'Nothing was done. This changed or was settled since: {{title}}. Send /inbox for the current list.',
          { title }
        )
      }
      await decideAeroInboxItem(deps.services(), project.root, choice.input)
      if (choice.input.kind === 'question') {
        void deps
          .retriage(project.root, choice.input.board, choice.input.card)
          .catch(() => undefined)
      }
      return `${choice.done}: ${title}`
    } catch (error) {
      return translate('aero.phone.refused', 'Not applied: {{title}}. {{reason}}', {
        title,
        reason: aeroPhoneLine(error instanceof Error ? error.message : String(error), 600)
      })
    } finally {
      applying.delete(subject)
    }
  }

  function describe(project: AeroPhoneProject, item: AeroPendingDecision) {
    const head = `[${project.name}]`
    switch (item.kind) {
      case 'delivery':
      case 'external_delivery': {
        const { outcome } = item.card
        const proof = outcome?.fullyProven
          ? translate('aero.phone.proven', 'Every acceptance criterion was proven.')
          : translate('aero.phone.notProven', 'Not every acceptance criterion was proven.')
        return {
          title: item.card.title,
          text: [
            `${head} ${translate('aero.phone.delivery', 'Delivery to review')}: ${aeroPhoneLine(item.card.title)}`,
            aeroPhoneText(outcome?.summary ?? '', 1500),
            proof,
            aeroPhoneLine(outcome?.pr ?? ''),
            translate('aero.phone.deliveryApp', 'To ask for changes, open the card in Aero Orca.')
          ]
        }
      }
      case 'suggestion':
        return {
          title: item.card.title,
          text: [
            `${head} ${translate('aero.phone.suggestion', 'Suggested card')}: ${aeroPhoneLine(item.card.title)}`,
            aeroPhoneText(item.card.suggestion?.reason ?? item.card.desc, 1500)
          ]
        }
      case 'question': {
        const { question } = aeroQuestionFor(item.question, deps.language())
        return {
          title: item.card.title,
          text: [
            `${head} ${translate('aero.phone.question', 'Question about')}: ${aeroPhoneLine(item.card.title)}`,
            aeroPhoneText(question, 1500)
          ]
        }
      }
      case 'credit':
        return {
          title: translate('aero.phone.credit', 'Quota work block'),
          text: [
            `${head} ${translate('aero.phone.creditText', 'Autopilot asks to use more of the weekly quota. Only the app can approve that.')}`
          ]
        }
    }
  }

  function choices(item: AeroPendingDecision): Choice[] {
    const merge = {
      label: translate('aero.phone.merge', 'Merge'),
      done: translate('aero.phone.merged', 'Merge accepted'),
      confirm: translate('aero.phone.confirmMerge', 'Merge this delivery?')
    }
    const discard = {
      label: translate('aero.phone.discard', 'Discard'),
      done: translate('aero.phone.discarded', 'Discarded'),
      confirm: translate(
        'aero.phone.confirmDiscard',
        'Discard this delivery and close its pull request?'
      )
    }
    switch (item.kind) {
      case 'delivery': {
        const { fingerprint, autopilotRun, id: card } = item.card
        if (!fingerprint || !autopilotRun) {
          return []
        }
        const input = {
          kind: item.kind,
          board: item.board,
          card,
          id: autopilotRun.id,
          fingerprint,
          comment: SOURCE,
          waiveCi: false
        }
        return [
          { ...merge, input: { ...input, action: 'merge' } },
          { ...discard, input: { ...input, action: 'discard' } }
        ]
      }
      case 'external_delivery': {
        const { kind, board } = item
        const target = {
          kind,
          board,
          card: item.card.id,
          pr: item.card.outcome?.pr ?? '',
          comment: SOURCE
        }
        return [
          { ...merge, input: { ...target, action: 'merge' } },
          { ...discard, input: { ...target, action: 'discard' } }
        ]
      }
      case 'suggestion': {
        const { kind, board } = item
        const target = { kind, board, card: item.card.id, comment: SOURCE }
        return [
          {
            label: translate('aero.phone.accept', 'Accept'),
            done: translate('aero.phone.accepted', 'Accepted'),
            input: { ...target, action: 'accept' }
          },
          {
            label: translate('aero.phone.dismiss', 'Dismiss'),
            done: translate('aero.phone.dismissed', 'Dismissed'),
            input: { ...target, action: 'dismiss' }
          }
        ]
      }
      case 'question': {
        const shown = aeroQuestionFor(item.question, deps.language())
        return item.question.options.map((answer, index) => {
          const label = aeroPhoneLine(shown.options[index] ?? answer, 60)
          return {
            label,
            done: translate('aero.phone.answered', 'Answered “{{answer}}”', { answer: label }),
            input: {
              kind: item.kind,
              board: item.board,
              card: item.card.id,
              question: item.question.id,
              answer,
              comment: SOURCE
            }
          }
        })
      }
      case 'credit':
        // Approving starts unattended work, so the phone can only refuse it.
        return [
          {
            label: translate('aero.phone.notToday', 'Not today'),
            done: translate('aero.phone.denied', 'Refused for today'),
            input: {
              kind: item.kind,
              reset: item.reset,
              day: item.day,
              choice: 'deny',
              until: null,
              comment: SOURCE
            }
          }
        ]
    }
  }

  return function card(project: AeroPhoneProject, item: AeroPendingDecision): AeroPhoneCard {
    const text = aeroPhoneText(describe(project, item).text.filter(Boolean).join('\n\n'))
    const subject = `${project.root}\n${item.key}`
    const apply = (choice: Choice) => async () => ({ text: await settle(project, item, choice) })
    return {
      text,
      subject,
      buttons: choices(item).map((choice) => ({
        label: choice.label,
        press: choice.confirm
          ? async () => ({
              text: `${text}\n\n${choice.confirm}`,
              subject,
              ttlMs: CONFIRM_MS,
              buttons: [
                {
                  label: `${translate('aero.phone.confirm', 'Confirm')}: ${choice.label}`,
                  press: apply(choice)
                },
                {
                  label: translate('aero.phone.cancel', 'Cancel'),
                  press: async () => card(project, item)
                }
              ]
            })
          : apply(choice)
      }))
    }
  }
}
