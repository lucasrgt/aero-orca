import type { AiVaultSession } from '../../../shared/ai-vault/contracts/ai-vault-types'
import { TEXT_TASK_PROMPT_OPENINGS } from '../../../shared/text-generation/text-task-prompt-openings'
import { AERO_EFFORT_JUDGE_PROMPT_OPENING } from '../../aero/aero-effort-judge-text'
import { AERO_CURATOR_PROMPT_OPENING } from '../../../shared/aero/aero-curator-prompt-opening'

export const MAX_TEXT_TASK_REQUEST_MESSAGES = 6

/** One-shot CLI runs (chat naming, dictation cleanup) aren't conversations; sessions with user follow-ups stay visible (#29973). */
export function isTextTaskRequestSession(session: AiVaultSession): boolean {
  if (session.previewMessagesTruncated || session.messageCount > MAX_TEXT_TASK_REQUEST_MESSAGES) {
    return false
  }
  const [request, ...followUps] = session.previewMessages.filter(
    (message) => message.role === 'user'
  )
  const text = request?.text.trimStart()
  return (
    followUps.length === 0 &&
    text !== undefined &&
    (TEXT_TASK_PROMPT_OPENINGS.some((opening) => text.startsWith(opening)) ||
      text.startsWith(AERO_EFFORT_JUDGE_PROMPT_OPENING) ||
      text.startsWith(AERO_CURATOR_PROMPT_OPENING))
  )
}
