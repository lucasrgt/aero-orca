import type { TelegramBotApiClient } from '../../telegram/telegram-bot-api'
import { translate } from '../../host/aero-translate-port'
import { createAeroPhoneAsk, type AeroPhoneAskDeps } from './aero-phone-ask'
import {
  AERO_PHONE_BUTTON_PREFIX,
  createAeroPhoneButtons,
  type AeroPhoneCard
} from './aero-phone-buttons'
import { isSameAeroPhoneChoice, type AeroPhoneChoice } from './aero-phone-choice'
import { AERO_PHONE_COMMAND, type AeroPhoneGate } from './aero-phone-gate'
import { createAeroPhoneInbox, type AeroPhoneInboxDeps } from './aero-phone-inbox'
import {
  createAeroPhoneLists,
  type AeroPhoneListDeps,
  type AeroPhonePlace
} from './aero-phone-lists'
import { createAeroPhoneMemory } from './aero-phone-memory'
import { createAeroPhoneQuota, type AeroPhoneQuotaDeps } from './aero-phone-quota'
import { aeroPhoneRunCard, type AeroPhoneRunDeps } from './aero-phone-runs'
import { createAeroPhoneNotes } from './aero-phone-notes'
import { postPatiently } from './aero-phone-sender'
import { aeroPhoneLine, aeroPhoneText } from './aero-phone-text'

export type AeroPhoneDeskDeps = AeroPhoneInboxDeps &
  AeroPhoneRunDeps &
  AeroPhoneAskDeps &
  AeroPhoneListDeps &
  Pick<AeroPhoneQuotaDeps, 'quota'> & {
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
    stop: () => Promise<void>
    now?: () => number
  }

/** Aero's commands and buttons in the owner's private chat with one of upstream's Telegram bots. */
export function createAeroPhoneDesk(deps: AeroPhoneDeskDeps) {
  const buttons = createAeroPhoneButtons(deps.now)
  const memory = createAeroPhoneMemory(deps.chosen)
  const lists = createAeroPhoneLists(deps)
  const asks = createAeroPhoneAsk(deps)
  const announceQuota = createAeroPhoneQuota({
    memory,
    quota: deps.quota,
    language: deps.language,
    now: deps.now ?? Date.now
  })

  async function send(card: AeroPhoneCard, threadId?: number): Promise<void> {
    const chosen = deps.chosen()
    if (chosen) {
      await sendTo(chosen, card, threadId)
    }
  }

  /** Throws unless `owner` got it, also when another bot or owner was chosen meanwhile. */
  async function sendTo(
    owner: AeroPhoneChoice,
    card: AeroPhoneCard,
    threadId?: number
  ): Promise<void> {
    const client = deps.client(owner.telegramBotId)
    if (!client || !isSameAeroPhoneChoice(deps.chosen(), owner)) {
      throw new Error('The Telegram bot is not connected')
    }
    const text = aeroPhoneText(card.text)
    const replyMarkup = buttons.markup(card)
    await postPatiently(() =>
      client.sendMessage({
        chatId: owner.ownerUserId,
        text,
        replyMarkup,
        messageThreadId: threadId,
        disableWebPagePreview: true
      })
    )
  }

  const notes = createAeroPhoneNotes(async (text, threadId) => {
    const chosen = deps.chosen()
    if (!chosen) {
      throw new Error('The Telegram bot is not connected')
    }
    await sendTo(chosen, { text }, threadId)
  })

  const inbox = createAeroPhoneInbox(deps, send)

  const help = (): AeroPhoneCard => ({
    text: translate(
      'aero.phone.help',
      'Aero Orca\n/inbox: decisions and notes waiting for you\n/routines: your automations\n/run: start one of your automations\n/agents: agents at work\n/ws: workspaces, and which project these commands are about\n/ask: a question about the project, answered from its notes and boards; it uses Claude quota\n/stop: stop Aero-owned work\n\nAny other message goes to this bot’s agent. Releasing Stop, grants and budgets stay in the app.'
    )
  })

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

  /** The project the owner chose with `/ws`, or the only one there is. */
  async function currentPlace(owner: AeroPhoneChoice): Promise<AeroPhonePlace | null> {
    const places = deps.places()
    const { project } = await memory.of(owner)
    return places.find(({ id }) => id === project) ?? (places.length === 1 ? places[0] : null)
  }

  async function workspacesCard(owner: AeroPhoneChoice, query: string): Promise<AeroPhoneCard> {
    return lists.workspaces(await currentPlace(owner), query, async (place) => {
      const kept = await memory.of(owner)
      kept.project = place?.id ?? null
      await memory.save(kept)
    })
  }

  async function ask(owner: AeroPhoneChoice, question: string, threadId?: number): Promise<void> {
    if (!question) {
      const text = translate('aero.phone.askUsage', 'Send /ask and your question in one message.')
      return send({ text }, threadId)
    }
    const place = await currentPlace(owner)
    if (!place) {
      const card = await workspacesCard(owner, '')
      const first = translate('aero.phone.askWhere', 'Choose the project, then send /ask again.')
      return send({ ...card, text: `${first}\n\n${card.text}` }, threadId)
    }
    await asks.ask(
      place,
      question,
      (text) => sendTo(owner, { text }, threadId),
      // Paid for, so a failed send waits for the next look like a note.
      (text) => notes.post({ title: question, text, threadId })
    )
  }

  const failed = (error: unknown): AeroPhoneCard => ({
    text: translate('aero.phone.listFailed', 'Could not be read: {{reason}}', {
      reason: aeroPhoneLine(error instanceof Error ? error.message : String(error), 600)
    })
  })

  const readOut = async (card: () => Promise<AeroPhoneCard>, threadId?: number): Promise<void> =>
    send(await card().catch(failed), threadId)

  async function command(name: string, rest: string, threadId?: number): Promise<void> {
    if (name === 'stop') {
      return send(await stopCard(), threadId)
    }
    const owner = deps.chosen()
    if (!owner) {
      return
    }
    switch (name) {
      case 'inbox':
        return inbox.send(threadId)
      case 'run':
        return send(await aeroPhoneRunCard(deps, rest), threadId)
      case 'routines':
        return readOut(async () => lists.routines(await currentPlace(owner)), threadId)
      case 'agents':
        return readOut(async () => lists.agents(await currentPlace(owner)), threadId)
      case 'ws':
        return readOut(() => workspacesCard(owner, rest), threadId)
      case 'ask':
        return ask(owner, rest, threadId).catch((error: unknown) => send(failed(error), threadId))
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
      inbox.forget()
      return
    }
    const failures: unknown[] = []
    for (const work of [
      notes.retry,
      inbox.announce,
      async () => {
        const owner = deps.chosen()
        if (owner) {
          await announceQuota(owner, (text) => sendTo(owner, { text }))
        }
      }
    ]) {
      await work().catch((error: unknown) => failures.push(error))
    }
    if (failures.length > 0) {
      throw failures[0]
    }
  }

  return {
    gate,
    announce,
    greet: () => send(help()),
    note: notes.note,
    /** Ends every button, the question being answered and the memory of what was announced. */
    reset: () => {
      buttons.clear()
      inbox.forget()
      notes.clear()
      asks.cancel()
    }
  }
}
