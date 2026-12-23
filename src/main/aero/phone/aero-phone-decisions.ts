import type { AeroDecisionInput, AeroPendingDecision } from '../../../shared/aero/aero-decisions'
import { aeroQuestionFor } from '../../../shared/aero/aero-kanban-translation'
import { translate } from '../../host/aero-translate-port'
import { decideAeroInboxItem } from '../autonomy/aero-decision-actions'
import { readAeroDecisionInbox, type AeroDecisionServices } from '../autonomy/aero-decision-inbox'
import type { AeroPhoneCard } from './aero-phone-buttons'
import { aeroPhoneLine, aeroPhoneText, aeroPhoneWhole } from './aero-phone-text'

const CONFIRM_MS = 5 * 60_000
const SOURCE = 'Decided on Telegram'
/** Leaves room for the line a card may end with. */
const MAX_CARD = 3200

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
    const head = `[${aeroPhoneLine(project.name, 80)}]`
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
            // An external delivery's proof is a field any board writer can set.
            item.kind === 'delivery' ? proof : '',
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
            suggestedIn(item)
          ]
        }
      case 'question': {
        const { question, asked } = askedIn(item, deps.language())
        return {
          title: item.card.title,
          text: [
            `${head} ${translate('aero.phone.question', 'Question about')}: ${aeroPhoneLine(item.card.title)}`,
            question,
            asked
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

  function choices(item: AeroPendingDecision, whole: boolean): Choice[] {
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
        const { fingerprint } = item.card
        return [
          ...(whole && fingerprint
            ? [
                {
                  label: translate('aero.phone.accept', 'Accept'),
                  done: translate('aero.phone.accepted', 'Accepted'),
                  input: { ...target, action: 'accept' as const, fingerprint }
                }
              ]
            : []),
          {
            label: translate('aero.phone.dismiss', 'Dismiss'),
            done: translate('aero.phone.dismissed', 'Dismissed'),
            input: { ...target, action: 'dismiss' }
          }
        ]
      }
      case 'question': {
        return askedIn(item, deps.language()).options.map((option, index) => {
          return {
            label: `${index + 1}. ${aeroPhoneLine(option.label, 50)}`,
            done: translate('aero.phone.answered', 'Answered “{{answer}}”', {
              answer: aeroPhoneLine(option.label)
            }),
            input: {
              kind: item.kind,
              board: item.board,
              card: item.card.id,
              question: item.question.id,
              answer: option.value,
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
    const { title, text: parts } = describe(project, item)
    const text = aeroPhoneText(parts.filter(Boolean).join('\n\n'), MAX_CARD)
    const subject = `${project.root}\n${item.key}`
    const whole = isWhole(item, text, deps.language())
    if (item.kind === 'question' && !whole) {
      return {
        title,
        text: `${text}\n\n${translate('aero.phone.notWhole', 'This question cannot be shown whole here, so answer it in Aero Orca.')}`
      }
    }
    const apply = (choice: Choice) => async () => ({ text: await settle(project, item, choice) })
    return {
      title,
      text:
        item.kind === 'suggestion' && !whole
          ? `${text}\n\n${translate('aero.phone.suggestionNotWhole', 'This card cannot be shown whole here, so it can only be accepted in Aero Orca.')}`
          : text,
      subject,
      buttons: choices(item, whole).map((choice) => ({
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

type AskedItem = Extract<AeroPendingDecision, { kind: 'question' }>

/** The question and its numbered options as the owner reads them; buttons only repeat the numbers. */
function askedIn(item: AskedItem, language: string) {
  const { question, options } = aeroQuestionFor(item.question, language)
  // The answer is stored in the original words, and anyone who writes boards can set the translation.
  const both = (shown: string, original: string) =>
    shown === original ? shown : `${shown} (${original})`
  return {
    question: both(question, item.question.question),
    options,
    asked: options
      // On one line each, or an option could draw numbered lines of its own.
      .map(({ label, value }, index) => `${index + 1}. ${both(label, value).replace(/\s+/g, ' ')}`)
      .join('\n')
  }
}

type SuggestedItem = Extract<AeroPendingDecision, { kind: 'suggestion' }>

/** Every fact the fingerprint covers, as the app lists them. A value's own lines are set in, or one could pose as a fact. */
function suggestedIn({ card }: SuggestedItem): string {
  const { reason = '', facts = [] } = card.suggestion ?? {}
  const rows = facts.map(({ key, value }) => `${key}: ${value}`)
  if (reason) {
    rows.push(`${translate('aero.phone.reason', 'Reason')}: ${reason}`)
  }
  return rows.map((row) => row.replace(/\r\n?|[\n\v\f\u0085\u2028\u2029]/g, '\n  ')).join('\n')
}

/** Nothing of `body` was cut, hidden or redacted on its way to the phone. */
const showsWhole = (text: string, body: string): boolean =>
  `${text}\n`.includes(`\n\n${aeroPhoneWhole(body)}\n`)

/** Only what the owner read in full may be accepted or answered: nothing cut, hidden, redacted or ambiguous. */
function isWhole(item: AeroPendingDecision, text: string, language: string): boolean {
  if (item.kind === 'suggestion') {
    return item.card.suggestion?.facts !== undefined && showsWhole(text, suggestedIn(item))
  }
  if (item.kind !== 'question') {
    return true
  }
  const { question, options, asked } = askedIn(item, language)
  const labels = options.map(({ label }) => aeroPhoneLine(label, Number.MAX_SAFE_INTEGER))
  return (
    showsWhole(text, `${question}\n\n${asked}`) &&
    labels.every((label) => label !== '') &&
    new Set(labels).size === labels.length
  )
}
