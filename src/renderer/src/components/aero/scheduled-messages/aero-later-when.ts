import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'

/** `14:30` today, or the weekday and time for a later day. */
export function aeroLaterWhen(runAt: number, now: number): string {
  const sameDay = new Date(runAt).toDateString() === new Date(now).toDateString()
  return uiDateTimeFormat(
    sameDay
      ? { hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', hour: '2-digit', minute: '2-digit' }
  ).format(runAt)
}
