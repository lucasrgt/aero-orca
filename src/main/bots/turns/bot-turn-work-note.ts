import type { AgentJournalMessageItem } from '#shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '#shared/bot-types'
import type { BotWorkChoices } from '#shared/bots/settings/bot-work-choices'
import type { BotWorkRecord } from '../work/bot-work-record'

export type BotTurnWorkNotes = Pick<BotWorkRecord, 'turnNote'> &
  Partial<Pick<BotWorkRecord, 'warmSlotNote'>>

/** Fork: a turn's work note, else what the bot's warm slots hold. */
export function botTurnWorkNote(
  work: () => BotTurnWorkNotes,
  botById: (botId: string) => Bot | undefined,
  choices: (botId: string) => BotWorkChoices | undefined
): (
  sessionId: string,
  message: Pick<AgentJournalMessageItem, 'origin'>,
  botId: string
) => Promise<string | null> {
  return async (sessionId, message, botId) =>
    (await work().turnNote(sessionId, message, choices)) ??
    (await work().warmSlotNote?.(botById(botId), sessionId)) ??
    null
}
