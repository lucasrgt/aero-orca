import { randomBytes } from 'node:crypto'
import type { TelegramInlineKeyboardMarkup } from '../../telegram/telegram-api-types'

export const AERO_PHONE_BUTTON_PREFIX = 'aero:'
const DAY_MS = 24 * 60 * 60_000

/** One message: its text and what each button does; the answer replaces the message. */
export type AeroPhoneCard = {
  text: string
  /** Names the card when it cannot be sent. */
  title?: string
  /** What the buttons decide. Newer buttons for it end the older ones. */
  subject?: string
  ttlMs?: number
  buttons?: { label: string; press: () => Promise<AeroPhoneCard> }[]
}

type Minted = { subject: string; until: number; press: () => Promise<AeroPhoneCard> }

/** Unguessable single-use buttons, kept in memory only: a restart ends them all. */
export function createAeroPhoneButtons(now: () => number = Date.now) {
  const minted = new Map<string, Minted>()
  const end = (ended: (button: Minted) => boolean): void => {
    for (const [token, button] of minted) {
      if (ended(button)) {
        minted.delete(token)
      }
    }
  }
  return {
    markup(card: AeroPhoneCard): TelegramInlineKeyboardMarkup | undefined {
      if (!card.buttons?.length) {
        return undefined
      }
      const subject = card.subject ?? randomBytes(9).toString('base64url')
      const until = now() + (card.ttlMs ?? DAY_MS)
      end((button) => button.subject === subject || button.until <= now())
      return {
        inline_keyboard: card.buttons.map(({ label, press }) => {
          const token = `${AERO_PHONE_BUTTON_PREFIX}${randomBytes(18).toString('base64url')}`
          minted.set(token, { subject, until, press })
          return [{ text: label, callback_data: token }]
        })
      }
    },
    /** Ends every button of the same subject before anything runs, so a second press finds none. */
    take(token: string): Minted['press'] | null {
      const button = minted.get(token)
      if (!button) {
        return null
      }
      end((other) => other.subject === button.subject)
      return button.until > now() ? button.press : null
    },
    clear: () => minted.clear()
  }
}
