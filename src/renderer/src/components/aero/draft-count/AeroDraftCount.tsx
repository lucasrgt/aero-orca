import { useCallback, useSyncExternalStore } from 'react'
import type React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { subscribeToNativeChatComposerDraft } from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { resolveNativeChatPastedText } from '../../native-chat/paste/native-chat-composer-pasted-text-references'
import { readNativeChatDraftCache } from '@/store/native-chat/drafts/native-chat-draft-views'

/** AF's quiet character count beside Send, hidden while the draft is empty; only it re-renders per key. */
export function AeroDraftCount({ scopeKey }: { scopeKey: string }): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const subscribe = useCallback(
    (listener: () => void) => subscribeToNativeChatComposerDraft(scopeKey, listener),
    [scopeKey]
  )
  const chars = useSyncExternalStore(
    subscribe,
    () =>
      // A collapsed paste counts as the file reference that is sent for it.
      resolveNativeChatPastedText(scopeKey, readNativeChatDraftCache(scopeKey)).length
  )
  if (chars === 0) {
    return null
  }
  const shown = chars.toLocaleString(locale)
  const label = t('aero.draftCount.tip', '{{chars}} characters, about {{tokens}} tokens', {
    chars: shown,
    tokens: Math.ceil(chars / 4).toLocaleString(locale)
  })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Drawn from an attribute: the toolbar re-measures itself on every text change inside it. */}
        <span
          role="img"
          aria-label={label}
          data-count={shown}
          className="mr-2 hidden cursor-default select-none self-center text-2xs tabular-nums text-chat-foreground-faint before:content-[attr(data-count)] @lg/composer-field:inline"
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
