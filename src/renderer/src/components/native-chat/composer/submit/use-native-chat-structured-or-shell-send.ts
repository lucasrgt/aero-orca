import { useCallback, useRef } from 'react'
import { translate } from '@/i18n/i18n'
import { createNewTerminalTab } from '@/lib/workspace/tabs/terminal-tab-create'
import { nativeChatShellCommand } from '../../../../../../shared/native-chat/input/native-chat-shell-command'
import { nativeChatComposerDraftLeftAfterSend } from '@/store/native-chat/drafts/native-chat-composer-draft-comparison'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { projectNativeChatPastedText } from '../../paste/native-chat-composer-pasted-text-references'
import {
  useNativeChatStructuredComposerSend,
  type NativeChatStructuredComposerSend,
  type UseNativeChatStructuredComposerSendArgs
} from './use-native-chat-structured-composer-send'

/**
 * Sends a structured chat's draft, or runs it when it starts with `!`: in a new terminal tab of the
 * chat's workspace, which already resolves the host, folder and shell. The output stays in that
 * terminal and never reaches the agent, so a command that prints a secret leaks nothing.
 */
export function useNativeChatStructuredOrShellSend(
  args: UseNativeChatStructuredComposerSendArgs
): NativeChatStructuredComposerSend {
  const send = useNativeChatStructuredComposerSend(args)
  const { draftScopeKey, imageAttachments, structuredTransport: transport } = args
  const { clearSkillOrigin, setCaret, setDraft } = args
  const starting = useRef(false)
  return useCallback<NativeChatStructuredComposerSend>(
    async (text, attachments = imageAttachments, intent) => {
      const submitted = readNativeChatComposerDraft(draftScopeKey)
      const command = nativeChatShellCommand(
        projectNativeChatPastedText(text, submitted.pastedTextFiles)
      )
      const worktreeId = transport?.worktreeId
      // A room's message goes to its bots, so `!` stays text there.
      if (command === null || !transport || !worktreeId || transport.addressReply) {
        return send(text, attachments, intent)
      }
      if (attachments.length > 0) {
        transport.onError(
          translate(
            'components.native-chat.composer.shellCommandAttachmentsUnsupported',
            'Remove attachments before running a ! command.'
          )
        )
        return false
      }
      // A second press while a remote host opens the terminal would run the command twice.
      if (starting.current) {
        return false
      }
      starting.current = true
      const isCurrent = transport.capturePresentation()
      const started = await new Promise<boolean>((resolve) =>
        createNewTerminalTab(worktreeId, undefined, { command, onSettled: resolve })
      ).finally(() => {
        starting.current = false
      })
      if (!started) {
        transport.onError(
          translate(
            'components.native-chat.composer.shellCommandFailed',
            'Could not start the ! command in a terminal.'
          )
        )
        return false
      }
      // Text typed while the terminal opened stays.
      const left = nativeChatComposerDraftLeftAfterSend(
        readNativeChatComposerDraft(draftScopeKey),
        submitted
      )
      if (left) {
        updateNativeChatComposerDraft(
          draftScopeKey,
          { text: left.text, document: left.document, images: left.images },
          'immediate'
        )
      }
      if (isCurrent()) {
        transport.onError(null)
        if (left) {
          setDraft(left.text)
          setCaret(left.text.length)
          clearSkillOrigin()
        }
      }
      return true
    },
    [clearSkillOrigin, draftScopeKey, imageAttachments, send, setCaret, setDraft, transport]
  )
}
