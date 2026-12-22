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
import type { AeroPhoneGate } from './aero-phone-gate'
import { aeroPhoneLine, aeroPhoneText } from './aero-phone-text'

const MAX_CARDS = 10
const MAX_NEW_CARDS = 5
const RUN_TTL_MS = 10 * 60_000

export type AeroPhoneChoice = { telegramBotId: string; ownerUserId: string }

export type AeroPhoneDeskDeps = AeroPhoneDecisionDeps & {
  chosen: () => AeroPhoneChoice | null
  client: (
    telegramBotId: string
  ) => Pick<TelegramBotApiClient, 'sendMessage' | 'editMessageText' | 'answerCallbackQuery'> | null
  /** False when this update was already handled, even before a restart. */
  claim: (telegramBotId: string, updateId: number) => Promise<boolean>
  projects: () => Promise<AeroPhoneProject[]>
  notes: (root: string) => Promise<AeroInboxNote[]>
  automations: () => { id: string; name: string }[]
  runAutomation: (id: string) => Promise<unknown>
  /** True as well when the controls cannot be read. */
  stopped: () => Promise<boolean>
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
    await client.sendMessage({
      chatId: chosen.ownerUserId,
      text: aeroPhoneText(card.text),
      replyMarkup: buttons.markup(card),
      messageThreadId: threadId,
      disableWebPagePreview: true
    })
  }

  const help = (): AeroPhoneCard => ({
    text: translate(
      'aero.phone.help',
      'Aero Orca\n/inbox: decisions and notes waiting for you\n/run: start one of your automations\n/stop: stop all unattended work\n\nAny other message goes to this bot’s agent. Releasing Stop, grants and budgets stay in the app.'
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
          text: translate('aero.phone.unreadable', '[{{project}}] could not be read: {{reason}}', {
            project: project.name,
            reason: aeroPhoneLine(error instanceof Error ? error.message : String(error))
          })
        })
      }
    }
    for (const card of cards.slice(0, MAX_CARDS)) {
      await send(card, threadId)
    }
    if (cards.length > MAX_CARDS) {
      await send(
        {
          text: translate('aero.phone.more', '{{count}} more are waiting in the app.', {
            count: cards.length - MAX_CARDS
          })
        },
        threadId
      )
    }
    if (unread > 0) {
      const title = translate('aero.phone.notes', 'Unread notes: {{total}}', { total: unread })
      await send({ text: [title, ...notes.slice(0, MAX_CARDS)].join('\n') }, threadId)
    }
    if (cards.length + unread === 0) {
      await send({ text: translate('aero.phone.nothing', 'Nothing is waiting for you.') }, threadId)
    }
  }

  async function runAutomation(id: string, name: string): Promise<AeroPhoneCard> {
    if (await deps.stopped()) {
      return stoppedCard()
    }
    try {
      await deps.runAutomation(id)
      return { text: translate('aero.phone.started', 'Started: {{name}}', { name }) }
    } catch (error) {
      return {
        text: translate('aero.phone.notStarted', 'Not started: {{name}}. {{reason}}', {
          name,
          reason: aeroPhoneLine(error instanceof Error ? error.message : String(error), 600)
        })
      }
    }
  }

  const stoppedCard = (): AeroPhoneCard => ({
    text: translate(
      'aero.phone.isStopped',
      'Aero is stopped, so nothing was started. Release Stop in the app.'
    )
  })

  /** Paid work: the message only lists, and one press starts one automation. */
  async function runCard(query: string): Promise<AeroPhoneCard> {
    if (await deps.stopped()) {
      return stoppedCard()
    }
    const found = deps
      .automations()
      .filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()))
    return found.length === 0
      ? { text: translate('aero.phone.noAutomation', 'No automation matches.') }
      : {
          text:
            found.length > MAX_CARDS
              ? translate(
                  'aero.phone.runMany',
                  'Which automation should start? These are the first ones; send /run with part of a name to narrow it down.'
                )
              : translate('aero.phone.run', 'Which automation should start?'),
          ttlMs: RUN_TTL_MS,
          buttons: found.slice(0, MAX_CARDS).map(({ id, name }) => {
            const label = aeroPhoneLine(name, 60)
            return { label, press: () => runAutomation(id, label) }
          })
        }
  }

  async function stopCard(): Promise<AeroPhoneCard> {
    try {
      await deps.stop()
      return {
        text: translate(
          'aero.phone.stopped',
          'Stopped. No unattended work runs until you release Stop in the app.'
        )
      }
    } catch {
      return {
        text: translate(
          'aero.phone.stoppedUnsaved',
          'Stopped, but Stop could not be saved: it lasts only until Aero Orca restarts.'
        )
      }
    }
  }

  async function command(name: string, rest: string, threadId?: number): Promise<void> {
    switch (name) {
      case 'inbox':
        return sendInbox(threadId)
      case 'run':
        return send(await runCard(rest), threadId)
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
    await client
      .editMessageText({ chatId, messageId, text, replyMarkup, disableWebPagePreview: true })
      .catch(() => client.sendMessage({ chatId, text, replyMarkup, disableWebPagePreview: true }))
  }

  // Detached: a merge can take minutes, and polling must go on so that /stop is heard.
  const detach = (work: Promise<void>): void => void work.catch(() => undefined)

  const gate: AeroPhoneGate = async (cred, update) => {
    const chosen = deps.chosen()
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
    const asked = /^\/(inbox|run|stop|help)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(
      message?.text?.trim() ?? ''
    )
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

  /** Sends what started waiting since the last look; a failed send throws and is tried again. */
  async function announce(): Promise<void> {
    if (!deps.chosen()) {
      known = null
      return
    }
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
        text: translate('aero.phone.manyNew', '{{count}} new decisions are waiting. Send /inbox.', {
          count: fresh.length
        })
      })
      fresh.forEach(({ mark }) => mark())
      return
    }
    for (const { card, mark } of fresh) {
      await send(card)
      mark()
    }
  }

  return {
    gate,
    announce,
    greet: () => send(help()),
    note: (title: string, body: string) => send({ text: `${title}\n${body}` }),
    /** Ends every button and the memory of what was announced. */
    reset: () => {
      buttons.clear()
      known = null
    }
  }
}
