import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { NativeChatPickerItem } from '../../../../../shared/native-chat/input/composer/native-chat-picker-items'
import type { SlashCommandSuggestion } from '../../../../../shared/native-chat/input/commands/native-chat-slash-commands'
import {
  parseAeroRepeatCommand,
  type AeroLoopStartResult
} from '../../../../../shared/aero/aero-chat-loop'
import type { NativeChatPickerState } from '../../native-chat/composer/pickers/use-native-chat-picker-state'
import type { NativeChatStructuredComposerTransport } from '../../native-chat/composer/submit/native-chat-structured-composer-transport'
import {
  clearNativeChatComposerDraftIfUnchanged,
  readNativeChatComposerDraft
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { aeroDraftIsPlainText } from '../scheduled-messages/aero-plain-draft'
import { startAeroChatLoop } from './aero-loops-store'

const NAME = 'repeat'

const usage = (): string =>
  translate(
    'aero.loop.usage',
    'Use /repeat <prompt>, /repeat 20 <prompt> (up to 500 turns) or /repeat loop:<name> for a loop saved in .aerofortress/loops.'
  )

const tooLong = (): string =>
  translate('aero.loop.tooLong', 'A loop prompt takes up to 20,000 characters.')

const REFUSED: Record<Extract<AeroLoopStartResult, { ok: false }>['reason'], () => string> = {
  invalid: usage,
  'too-long': tooLong,
  'chat-unavailable': () =>
    translate(
      'aero.loop.unavailable',
      'Loops run in open chats of this computer. Send a first message here, then start the loop.'
    ),
  'already-looping': () =>
    translate('aero.loop.already', 'This chat already has a loop. Stop it to start another.'),
  'global-stop': () =>
    translate(
      'aero.loop.globalStop',
      'Aero autonomy is stopped. Resume it on the Aero board to start a loop.'
    ),
  'saved-not-found': () =>
    translate('aero.loop.savedMissing', 'No loop with that name in .aerofortress/loops.'),
  'not-saved': () => translate('aero.loop.notSaved', 'The loop could not be saved, so it is off.')
}

/** The `/repeat` row in a desktop chat's slash menu. */
export function withAeroRepeatRow(
  commands: readonly SlashCommandSuggestion[]
): SlashCommandSuggestion[] {
  return isWebClientLocation()
    ? [...commands]
    : [
        ...commands.filter((command) => command.name !== NAME),
        {
          name: NAME,
          description: translate(
            'aero.loop.command',
            'Repeat a prompt after every turn until the agent reports it done'
          ),
          argumentHint: translate('aero.loop.commandHint', '[turns] <prompt>'),
          orcaOwned: true
        }
      ]
}

// A second Enter while main saves the first must not start the draft twice.
const starting = new Set<string>()

export type AeroRepeatCommand = {
  matchesDraft: (draft: string) => boolean
  /** Starts a loop from a `/repeat` draft; false means the draft is not this command's. */
  consume: (draft: string) => boolean
  interceptPick: <TItem extends NativeChatPickerItem>(
    pick: (item: TItem) => void
  ) => (item: TItem) => void
}

/** Fork: `/repeat [turns] <prompt>` loops a prompt in this chat; main runs it. */
export function useAeroRepeatCommand(args: {
  structuredTransport:
    | Pick<NativeChatStructuredComposerTransport, 'sessionId' | 'onError'>
    | undefined
  picker: Pick<NativeChatPickerState, 'completeItem'>
  editor: { setCaret: Dispatch<SetStateAction<number>> }
}): AeroRepeatCommand {
  const { structuredTransport } = args
  const { setCaret } = args.editor
  const { completeItem } = args.picker
  const matchesDraft = useCallback(
    (draft: string) => structuredTransport !== undefined && parseAeroRepeatCommand(draft) !== null,
    [structuredTransport]
  )
  const consume = useCallback(
    (draft: string): boolean => {
      const command = parseAeroRepeatCommand(draft)
      if (!structuredTransport || !command) {
        return false
      }
      const { onError, sessionId } = structuredTransport
      if (isWebClientLocation()) {
        onError(translate('aero.loop.desktopOnly', 'Start loops from the Aero desktop app.'))
        return true
      }
      if (command.kind === 'invalid') {
        onError(command.reason === 'too-long' ? tooLong() : usage())
        return true
      }
      const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
      if (starting.has(scopeKey)) {
        return true
      }
      const submitted = readNativeChatComposerDraft(scopeKey)
      if (!aeroDraftIsPlainText(scopeKey, submitted, draft)) {
        onError(
          translate(
            'aero.loop.textOnly',
            'Loops take plain text only. Remove attachments and chat mentions, then send it again.'
          )
        )
        return true
      }
      starting.add(scopeKey)
      void startAeroChatLoop(sessionId, draft).then((result) => {
        starting.delete(scopeKey)
        if (!result.ok) {
          onError(REFUSED[result.reason]())
          return
        }
        if (clearNativeChatComposerDraftIfUnchanged(scopeKey, submitted)) {
          setCaret(0)
        }
        onError(null)
      })
      return true
    },
    [setCaret, structuredTransport]
  )
  // The row needs a prompt after it, so a pick completes the command instead of sending it.
  const interceptPick = useCallback(
    <TItem extends NativeChatPickerItem>(pick: (item: TItem) => void) =>
      (item: TItem) => {
        if (item.kind === 'command' && item.orcaOwned && item.name === NAME) {
          completeItem(item)
        } else {
          pick(item)
        }
      },
    [completeItem]
  )
  return { matchesDraft, consume, interceptPick }
}
