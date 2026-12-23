import { translate } from '../../host/aero-translate-port'
import { TelegramApiError } from '../../telegram/telegram-api-types'
import { aeroPhoneLine } from './aero-phone-text'

const MAX_TRIES = 3
const MAX_WAIT_SEC = 60
const MAX_NAMED = 10

/** Posts, waiting as long as Telegram asks when it limits the rate, up to a minute at a time. */
export async function postPatiently<T>(post: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await post()
    } catch (error) {
      const limited = error instanceof TelegramApiError && error.kind === 'rate_limit'
      const seconds = limited ? (error.retryAfterSec ?? 1) : Infinity
      if (attempt >= MAX_TRIES || seconds > MAX_WAIT_SEC) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
    }
  }
}

/** Telegram will never take this message, however often it is sent. */
export const isRefusedForGood = (error: unknown): boolean =>
  error instanceof TelegramApiError && (error.httpStatus === 400 || error.httpStatus === 413)

/** Names what the owner did not get, so that nothing is hidden by a failed send. */
export function unsentText(titles: readonly string[]): string {
  return translate(
    'aero.phone.unsent',
    'Could not be sent here ({{total}}): {{titles}}. Open Aero Orca to see them.',
    {
      total: titles.length,
      titles: titles
        .slice(0, MAX_NAMED)
        .map((title) => aeroPhoneLine(title, 100))
        .join('; ')
    }
  )
}
