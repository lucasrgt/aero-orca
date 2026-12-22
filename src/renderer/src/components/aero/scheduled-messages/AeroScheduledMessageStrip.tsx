import type React from 'react'
import { AlarmClock, Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  removeAeroScheduledMessage,
  sendAeroScheduledMessageNow,
  useAeroScheduledMessages
} from './aero-scheduled-messages-store'
import { aeroLaterWhen } from './aero-later-when'

/** Fork: this chat's `/later` messages above the composer, each with Send now and Cancel. */
export function AeroScheduledMessageStrip({
  sessionId
}: {
  sessionId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const all = useAeroScheduledMessages()
  const mine = all.filter((m) => m.sessionId === sessionId).sort((a, b) => a.runAt - b.runAt)
  const now = useNow(60_000, mine.length > 0)
  // A web client has no reach into the desktop host's list.
  if (mine.length === 0 || isWebClientLocation()) {
    return null
  }
  return (
    <div
      className="shrink-0 px-1.5 py-1 text-xs text-muted-foreground"
      data-aero-scheduled
      data-composer-tray-row=""
    >
      <div className="flex h-6 items-center gap-2 px-1.5 font-medium text-foreground">
        <AlarmClock className="size-3.5" aria-hidden />
        {t('aero.later.title', 'Scheduled')}
      </div>
      <ul className="flex flex-col">
        {mine.map((m) => (
          <li key={m.id} className="group flex min-h-7 items-center gap-2 rounded-md px-1.5">
            <span className="shrink-0 tabular-nums">{aeroLaterWhen(m.runAt, now)}</span>
            <span className="min-w-0 flex-1 truncate text-foreground" title={m.text}>
              {m.text}
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('aero.later.sendNow', 'Send now')}
              title={t('aero.later.sendNow', 'Send now')}
              onClick={() => sendAeroScheduledMessageNow(m.id)}
            >
              <Send />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('aero.later.cancel', 'Cancel')}
              title={t('aero.later.cancel', 'Cancel')}
              onClick={() => removeAeroScheduledMessage(m.id)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
