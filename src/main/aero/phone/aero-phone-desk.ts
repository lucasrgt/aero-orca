import type { TelegramBotApiClient } from '../../telegram/telegram-bot-api'
import type { AeroInboxNote } from '../../../shared/aero/aero-inbox'
import { translate } from '../../host/aero-translate-port'
import { readAeroDecisionInbox } from '../autonomy/aero-decision-inbox'
import {
  AERO_PHONE_BUTTON_PREFIX,
  createAeroPhoneButtons,
  type AeroPhoneCard
} from './aero-phone-buttons'
import {
  createAeroPhoneDecisions,
  type AeroPhoneDecisionDeps,
  type AeroPhoneProject
} from './aero-phone-decisions'
import type { AeroPhoneChoice } from './aero-phone-choice'
import { AERO_PHONE_COMMAND, type AeroPhoneGate } from './aero-phone-gate'
import { aeroPhoneRunCard, type AeroPhoneRunDeps } from './aero-phone-runs'
import { createAeroPhoneNotes } from './aero-phone-notes'
import { isRefusedForGood, postPatiently, unsentText } from './aero-phone-sender'
import { aeroPhoneLine, aeroPhoneText } from './aero-phone-text'

const MAX_CARDS = 10
const MAX_NEW_CARDS = 5

export type AeroPhoneDeskDeps = AeroPhoneDecisionDeps &
  AeroPhoneRunDeps & {
    /** What the owner saved; the gate goes by it even while the bot is still connecting. */
    saved: () => AeroPhoneChoice | null
    /** The saved choice while its bot is connected and still paired with that owner. */
    chosen: () => AeroPhoneChoice | null
    client: (
      telegramBotId: string
    ) => Pick<
      TelegramBotApiClient,
      'sendMessage' | 'editMessageText' | 'answerCallbackQuery'
    > | null
    /** False when this update was already handled, even before a restart; throws when that cannot be told. */
    claim: (telegramBotId: string, updateId: number) => Promise<boolean>
    projects: () => Promise<AeroPhoneProject[]>
    notes: (root: string) => Promise<AeroInboxNote[]>
    stop: () => Promise<void>
    now?: () => number
  }

/** Aero's commands and buttons in the owner's private chat with one of upstream's Telegram bots. */
export function createAeroPhoneDesk(deps: AeroPhoneDeskDeps) {
  const buttons = createAeroPhoneButtons(deps.now)
  const decisionCard = createAeroPhoneDecisions(deps)
  let known: Map<string, Set<string>> | null = null

  async function send(card: AeroPhoneCard, threadId?: number): Promise<void> {
    const chosen = deps.chosen()
    const client = chosen && deps.client(chosen.telegramBotId)
    if (!client) {
      return
    }
    const text = aeroPhoneText(card.text)
    const replyMarkup = buttons.markup(card)
    await postPatiently(() =>
      client.sendMessage({
        chatId: chosen.ownerUserId,
        text,
        replyMarkup,
        messageThreadId: threadId,
        disableWebPagePreview: true
      })
    )
  }

  const notes = createAeroPhoneNotes(async (text) => {
    if (!deps.chosen()) {
      throw new Error('The Telegram bot is not connected')
    }
    await send({ text })
  })

  const help = (): AeroPhoneCard => ({
    text: translate(
      'aero.phone.help',
      'Aero Orca\n/inbox: decisions and notes waiting for you\n/run: start one of your automations\n/stop: stop Aero-owned work\n\nAny other message goes to this bot’s agent. Releasing Stop, grants and budgets stay in the app.'
    )
  })

  async function sendInbox(threadId?: number): Promise<void> {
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
      await send(card, threadId).catch(() => unsent.push(card.title ?? card.text))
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
      await send({ text: unsentText(unsent) }, threadId)
    }
  }

  async function stopCard(): Promise<AeroPhoneCard> {
    try {
      await deps.stop()
      return {
        text: translate(
          'aero.phone.stopped',
          'Stopped Aero-owned work. Orca bots and automations are not affected. A PR already being published finishes safely. Only the app can release Stop.'
        )
      }
    } catch {
      return {
        text: translate(
          'aero.phone.stoppedUnsaved',
          'Stopped Aero-owned work, but Stop could not be saved: it lasts only until Aero Orca restarts. Orca bots and automations are not affected.'
        )
      }
    }
  }

  async function command(name: string, rest: string, threadId?: number): Promise<void> {
    switch (name) {
      case 'inbox':
        return sendInbox(threadId)
      case 'run':
        return send(await aeroPhoneRunCard(deps, rest), threadId)
      case 'stop':
        return send(await stopCard(), threadId)
      default:
        return send(help(), threadId)
    }
  }

  async function press(telegramBotId: string, id: string, token: string, messageId: number) {
    const run = buttons.take(token)
    const client = deps.client(telegramBotId)
    // Telegram drops the spinner on its own when this fails.
    void client
      ?.answerCallbackQuery({
        callbackQueryId: id,
        text: run
          ? undefined
          : translate('aero.phone.expired', 'This button no longer works. Send /inbox.')
      })
      .catch(() => undefined)
    if (!run) {
      return
    }
    const card = await run()
    const chatId = deps.chosen()?.ownerUserId
    if (!client || !chatId) {
      return
    }
    const replyMarkup = buttons.markup(card)
    const text = aeroPhoneText(card.text)
    const message = { chatId, text, replyMarkup, disableWebPagePreview: true }
    await client
      .editMessageText({ ...message, messageId })
      .catch(() => postPatiently(() => client.sendMessage(message)))
  }

  // Detached: a merge can take minutes, and polling must go on so that /stop is heard.
  const detach = (work: Promise<void>): void => void work.catch(() => undefined)

  const gate: AeroPhoneGate = async (cred, update) => {
    const chosen = deps.saved()
    if (
      !chosen ||
      chosen.telegramBotId !== cred.telegramBotId ||
      chosen.ownerUserId !== cred.ownerUserId
    ) {
      return false
    }
    const { message, callback_query: callback } = update
    const from = callback ? callback.from : message?.from
    const chat = (callback ? callback.message : message)?.chat
    if (
      chat?.type !== 'private' ||
      String(from?.id) !== chosen.ownerUserId ||
      String(chat.id) !== chosen.ownerUserId
    ) {
      return true
    }
    if (callback) {
      if (!callback.data?.startsWith(AERO_PHONE_BUTTON_PREFIX) || !callback.message) {
        return false
      }
      if (await deps.claim(cred.telegramBotId, update.update_id)) {
        detach(press(cred.telegramBotId, callback.id, callback.data, callback.message.message_id))
      }
      return true
    }
    const asked = AERO_PHONE_COMMAND.exec(message?.text?.trim() ?? '')
    // A forwarded message is someone else's text, never the owner's command.
    if (!message || !asked || 'forward_origin' in message) {
      return false
    }
    if (await deps.claim(cred.telegramBotId, update.update_id)) {
      const threadId =
        message.is_topic_message && message.message_thread_id !== 1
          ? message.message_thread_id
          : undefined
      detach(command(asked[1].toLowerCase(), asked[2]?.trim() ?? '', threadId))
    }
    return true
  }

  /** Sends what started waiting since the last look; what could not be sent yet throws and is tried again. */
  async function announce(): Promise<void> {
    if (!deps.chosen()) {
      known = null
      return
    }
    const failures: unknown[] = []
    for (const work of [notes.retry, announceDecisions]) {
      await work().catch((error: unknown) => failures.push(error))
    }
    if (failures.length > 0) {
      throw failures[0]
    }
  }

  async function announceDecisions(): Promise<void> {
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
    gate,
    announce,
    greet: () => send(help()),
    note: notes.note,
    /** Ends every button and the memory of what was announced. */
    reset: () => {
      buttons.clear()
      known = null
      notes.clear()
    }
  }
}
