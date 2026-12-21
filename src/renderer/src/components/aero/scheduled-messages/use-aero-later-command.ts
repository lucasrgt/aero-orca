import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { parseAeroLaterCommand } from '../../../../../shared/aero/aero-later-command'
import type { NativeChatStructuredComposerTransport } from '../../native-chat/composer/submit/native-chat-structured-composer-transport'
import { nativeChatPendingAttachmentSnapshot } from '../../native-chat/attachments/chips/native-chat-pending-attachment-cache'
import {
  clearNativeChatComposerDraftIfUnchanged,
  readNativeChatComposerDraft
} from '../../native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '../../native-chat/drafts/native-chat-draft-scope'
import { promptHasAttachmentReferences } from '../../native-chat/composer/editor/native-chat-prompt-document'
import { NATIVE_CHAT_PASTED_TEXT_TOKEN } from '../../native-chat/paste/native-chat-pasted-text-reference'
import { mayHoldAgentReferences } from '../../../../../shared/orchestration/mailbox/orchestration-agent-reference'
import { promptHasAgentReferences } from '../../native-chat/composer/pickers/native-chat-agent-reference-send'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { addAeroScheduledMessage } from './aero-scheduled-messages-store'
import { aeroLaterWhen } from './aero-later-when'

const INVALID: Record<string, () => string> = {
  'bad-time': () =>
    translate(
      'aero.later.badTime',
      'Use /later 30m, /later 2h, /later 1h30 (a delay) or /later 14:30 / 14h30 (a time), then the message.'
    ),
  'too-far': () => translate('aero.later.tooFar', 'A message can be scheduled up to 7 days ahead.'),
  'missing-text': () => translate('aero.later.missingText', 'Write the message after the time.')
}

// A second Enter while main saves the first must not schedule the draft twice.
const saving = new Set<string>()

export type AeroLaterCommand = {
  matchesDraft: (draft: string) => boolean
  /** Schedules a `/later` draft; false means the draft is not this command's. */
  consume: (draft: string) => boolean
}

/** Fork: `/later <when> <message>` holds the message and sends it to this chat at that time. */
export function useAeroLaterCommand(args: {
  structuredTransport:
    | Pick<NativeChatStructuredComposerTransport, 'sessionId' | 'worktreeId' | 'onError'>
    | undefined
  editor: { setCaret: Dispatch<SetStateAction<number>> }
}): AeroLaterCommand {
  const { structuredTransport } = args
  const { setCaret } = args.editor
  const matchesDraft = useCallback(
    (draft: string) =>
      structuredTransport !== undefined && parseAeroLaterCommand(draft, Date.now()) !== null,
    [structuredTransport]
  )
  const consume = useCallback(
    (draft: string): boolean => {
      const now = Date.now()
      const command = parseAeroLaterCommand(draft, now)
      if (!structuredTransport || !command) {
        return false
      }
      const { onError, sessionId, worktreeId } = structuredTransport
      // The desktop host keeps the list and sends from the window that holds the chat.
      if (isWebClientLocation()) {
        onError(translate('aero.later.desktopOnly', 'Schedule messages from the Aero desktop app.'))
        return true
      }
      if (!worktreeId) {
        onError(
          translate('aero.later.notReady', 'This chat is still opening. Try again in a moment.')
        )
        return true
      }
      if (command.kind === 'invalid') {
        onError(INVALID[command.reason]())
        return true
      }
      const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
      if (saving.has(scopeKey)) {
        return true
      }
      const submitted = readNativeChatComposerDraft(scopeKey)
      if (
        submitted.images.length > 0 ||
        nativeChatPendingAttachmentSnapshot(scopeKey).length > 0 ||
        promptHasAttachmentReferences(submitted.document) ||
        NATIVE_CHAT_PASTED_TEXT_TOKEN.test(draft) ||
        (mayHoldAgentReferences(draft) && promptHasAgentReferences(submitted.document))
      ) {
        onError(
          translate(
            'aero.later.textOnly',
            'Scheduled messages take plain text only. Remove attachments and chat mentions, then send it again.'
          )
        )
        return true
      }
      const message = {
        id: createNonSecureContextUuid(),
        sessionId,
        worktreeId,
        text: command.text,
        runAt: command.runAt,
        createdAt: now
      }
      // The draft stays until main has the message, so a refused save loses nothing.
      saving.add(scopeKey)
      void addAeroScheduledMessage(message).then((saved) => {
        saving.delete(scopeKey)
        if (!saved) {
          onError(translate('aero.later.notSaved', 'The message could not be scheduled.'))
          return
        }
        if (clearNativeChatComposerDraftIfUnchanged(scopeKey, submitted)) {
          setCaret(0)
        }
        onError(null)
        toast.success(
          translate('aero.later.scheduled', 'Message scheduled for {{when}}', {
            when: aeroLaterWhen(command.runAt, now)
          })
        )
      })
      return true
    },
    [setCaret, structuredTransport]
  )
  return { matchesDraft, consume }
}
