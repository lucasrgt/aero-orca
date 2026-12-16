import { useEffect, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NativeChatNewRowsMarkerState } from './native-chat-new-rows-marker'

/** Fields in the pane that take text for something other than the conversation. */
const NOT_THE_CONVERSATION = '[data-native-chat-typing-redirect-ignore="true"]'

export function NativeChatNewRowsMarker({
  marker: { onDismiss },
  className
}: {
  marker: NativeChatNewRowsMarkerState
  /** Margins from the row, which knows what sits above and below the line. */
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const ref = useRef<HTMLDivElement>(null)
  const label = t('components.native-chat.newRowsMarker', 'New')

  useEffect(() => {
    const pane = ref.current?.closest('[data-native-chat-root]')
    // Only conversation input dismisses the marker; Find and other unrelated fields do not.
    const onInput = (event: Event): void => {
      if (!(event.target instanceof Element && event.target.closest(NOT_THE_CONVERSATION))) {
        onDismiss()
      }
    }
    pane?.addEventListener('beforeinput', onInput)
    return () => pane?.removeEventListener('beforeinput', onInput)
  }, [onDismiss])

  return (
    <div
      ref={ref}
      role="separator"
      aria-label={label}
      // Nothing to click; pulled up over your bubble's copy button, it must not take its clicks or hover.
      className={cn('pointer-events-none flex items-center gap-2.5', className)}
    >
      <span
        aria-hidden
        className="h-px flex-1 bg-linear-to-r from-transparent to-chat-composer-border"
      />
      <span className="inline-flex items-center gap-1.5 rounded-full border border-chat-composer-border bg-chat-pane px-2.5 py-0.5 text-2xs font-medium tracking-[0.01em] text-chat-foreground-faint shadow-2xs">
        <span aria-hidden className="size-[5px] shrink-0 rounded-full bg-chat-foreground/65" />
        <span>{label}</span>
      </span>
      <span
        aria-hidden
        className="h-px flex-1 bg-linear-to-l from-transparent to-chat-composer-border"
      />
    </div>
  )
}

/** Keep the live region mounted before inserting text so screen readers announce it. */
export function NativeChatNewRowsAnnouncement({ marked }: { marked: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div aria-live="polite" className="sr-only">
      {marked
        ? t(
            'components.native-chat.newRowsAnnouncement',
            'New messages arrived while you were away'
          )
        : null}
    </div>
  )
}
