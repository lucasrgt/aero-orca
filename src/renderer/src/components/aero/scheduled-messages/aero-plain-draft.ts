import { nativeChatPendingAttachmentSnapshot } from '@/store/native-chat/attachments/native-chat-pending-attachment-cache'
import type { readNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { promptHasAttachmentReferences } from '../../native-chat/composer/editor/native-chat-prompt-document'
import { NATIVE_CHAT_PASTED_TEXT_TOKEN } from '@/store/native-chat/drafts/native-chat-pasted-text-reference'
import { mayHoldAgentReferences } from '../../../../../shared/orchestration/mailbox/orchestration-agent-reference'
import { promptHasAgentReferences } from '../../native-chat/composer/pickers/native-chat-agent-reference-send'

/** Main sends these messages later, as text: an attachment or a chat mention would be lost. */
export function aeroDraftIsPlainText(
  scopeKey: string,
  submitted: ReturnType<typeof readNativeChatComposerDraft>,
  draft: string
): boolean {
  return !(
    submitted.images.length > 0 ||
    nativeChatPendingAttachmentSnapshot(scopeKey).length > 0 ||
    promptHasAttachmentReferences(submitted.document) ||
    NATIVE_CHAT_PASTED_TEXT_TOKEN.test(draft) ||
    (mayHoldAgentReferences(draft) && promptHasAgentReferences(submitted.document))
  )
}
