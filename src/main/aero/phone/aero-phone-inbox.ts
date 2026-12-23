import type { AeroInboxNote } from '../../../shared/aero/aero-inbox'
import { translate } from '../../host/aero-translate-port'
import { readAeroDecisionInbox } from '../autonomy/aero-decision-inbox'
import type { AeroPhoneCard } from './aero-phone-buttons'
import {
  createAeroPhoneDecisions,
  type AeroPhoneDecisionDeps,
  type AeroPhoneProject
} from './aero-phone-decisions'
import { isRefusedForGood, unsentText } from './aero-phone-sender'
import { aeroPhoneLine } from './aero-phone-text'

const MAX_CARDS = 10
const MAX_NEW_CARDS = 5

export type AeroPhoneInboxDeps = AeroPhoneDecisionDeps & {
  projects: () => Promise<AeroPhoneProject[]>
  notes: (root: string) => Promise<AeroInboxNote[]>
}

/** Throws unless the owner who asked, or who was the chosen one when a look began, got it. */
type Send = (card: AeroPhoneCard) => Promise<void>

/** What waits for the owner: all of it for `/inbox`, and what is new since the last look. */
export function createAeroPhoneInbox(deps: AeroPhoneInboxDeps) {
  const decisionCard = createAeroPhoneDecisions(deps)
  let known: Map<string, Set<string>> | null = null

  async function sendAll(send: Send): Promise<void> {
    const cards: AeroPhoneCard[] = []
    const notes: string[] = []
    let unread = 0
    for (const project of await deps.projects()) {
      try {
        const { pending } = await readAeroDecisionInbox(deps.services(), project.root)
        cards.push(...pending.map((item) => decisionCard(project, item)))
        const waiting = (await deps.notes(project.root)).filter((note) => !note.read)
        unread += waiting.length
        notes.push(...waiting.map((n) => `- [${project.name}] ${aeroPhoneLine(n.summary)}`))
      } catch (error) {
        cards.push({
          title: project.name,
          text: translate('aero.phone.unreadable', '[{{project}}] could not be read: {{reason}}', {
            project: project.name,
            reason: aeroPhoneLine(error instanceof Error ? error.message : String(error))
          })
        })
      }
    }
    const unsent: string[] = []
    const attempt = async (card: AeroPhoneCard): Promise<void> => {
      await send(card).catch(() => unsent.push(card.title ?? card.text))
    }
    for (const card of cards.slice(0, MAX_CARDS)) {
      await attempt(card)
    }
    if (cards.length > MAX_CARDS) {
      const total = cards.length - MAX_CARDS
      await attempt({
        text: translate('aero.phone.more', 'Waiting in the app as well: {{total}}', { total })
      })
    }
    if (unread > 0) {
      const title = translate('aero.phone.notes', 'Unread notes from agents: {{total}}', {
        total: unread
      })
      await attempt({ title, text: [title, ...notes.slice(0, MAX_CARDS)].join('\n') })
    }
    if (cards.length + unread === 0) {
      await attempt({ text: translate('aero.phone.nothing', 'Nothing is waiting for you.') })
    }
    if (unsent.length > 0) {
      await send({ text: unsentText(unsent) })
    }
  }

  async function announceDecisions(send: Send): Promise<void> {
    const first = known === null
    const before = (known ??= new Map())
    const fresh: { card: AeroPhoneCard; mark: () => void }[] = []
    for (const project of await deps.projects()) {
      const inbox = await readAeroDecisionInbox(deps.services(), project.root).catch(() => null)
      if (!inbox) {
        continue
      }
      const seen = before.get(project.root)
      const kept = new Set<string>()
      before.set(project.root, kept)
      for (const item of inbox.pending) {
        if (first || seen?.has(item.key) || inbox.reportOnly) {
          kept.add(item.key)
        } else {
          fresh.push({ card: decisionCard(project, item), mark: () => kept.add(item.key) })
        }
      }
    }
    if (fresh.length > MAX_NEW_CARDS) {
      await send({
        text: translate('aero.phone.manyNew', '{{total}} new decisions are waiting. Send /inbox.', {
          total: fresh.length
        })
      })
      fresh.forEach(({ mark }) => mark())
      return
    }
    const refused: typeof fresh = []
    let failure: unknown
    for (const entry of fresh) {
      try {
        await send(entry.card)
        entry.mark()
      } catch (error) {
        if (isRefusedForGood(error)) {
          refused.push(entry)
        } else {
          failure ??= error
        }
      }
    }
    if (refused.length > 0) {
      await send({ text: unsentText(refused.map(({ card }) => card.title ?? card.text)) })
      refused.forEach(({ mark }) => mark())
    }
    if (failure !== undefined) {
      throw failure
    }
  }

  return {
    send: sendAll,
    announce: announceDecisions,
    forget: (): void => {
      known = null
    }
  }
}
