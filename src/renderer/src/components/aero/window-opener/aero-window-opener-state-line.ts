import type { useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type {
  AeroOpenerLast,
  AeroOpenerStatus
} from '../../../../../shared/aero/aero-window-opener'

type Translate = ReturnType<typeof useTranslate>
const time = (at: number) =>
  uiDateTimeFormat({ weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(at)

export function aeroOpenerStateLine(t: Translate, status: AeroOpenerStatus): string {
  if (!status.enabled) {
    return t('aero.windowOpener.state.off', 'Off. Nothing is sent.')
  }
  if (status.stopped) {
    return t('aero.windowOpener.state.stopped', 'Paused: Aero autonomy is stopped.')
  }
  if (status.paused) {
    return t(
      'aero.windowOpener.state.paused',
      'Paused since Aero Orca started. Nothing is sent until you review and resume it.'
    )
  }
  return t('aero.windowOpener.state.next', 'Next: {{when}}, with {{account}}.', {
    when: status.next === undefined ? '—' : time(status.next),
    account: status.account ?? '—'
  })
}

/** What became of the latest chosen time. */
export function aeroOpenerLastLine(t: Translate, last: AeroOpenerLast): string {
  const when = time(last.at),
    { detail } = last
  if (last.outcome === 'sent') {
    return t('aero.windowOpener.last.sent', '{{when}}: window opened.', { when })
  }
  if (last.outcome === 'sending') {
    return t(
      'aero.windowOpener.last.sending',
      '{{when}}: request sent, no answer recorded yet. It is not repeated.',
      { when }
    )
  }
  if (last.outcome === 'failed') {
    return t('aero.windowOpener.last.failed', '{{when}}: the request failed. {{detail}}', {
      when,
      detail
    })
  }
  switch (last.code) {
    case 'open':
      return t('aero.windowOpener.last.open', '{{when}}: a window was already open.', { when })
    case 'week':
      return t('aero.windowOpener.last.week', '{{when}}: the weekly quota is used up.', { when })
    case 'account':
      return t(
        'aero.windowOpener.last.account',
        '{{when}}: not sent, because Claude is now signed in as {{detail}}. Turn this off and on to use that account.',
        { when, detail }
      )
    case 'stopped':
      return t('aero.windowOpener.last.stopped', '{{when}}: not sent, you pressed Stop.', { when })
    case 'usage':
    case 'error':
    case '':
      return t(
        'aero.windowOpener.last.usage',
        '{{when}}: not sent, the Claude usage could not be verified. {{detail}}',
        { when, detail }
      ).trim()
  }
}
