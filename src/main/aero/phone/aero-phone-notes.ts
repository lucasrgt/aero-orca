import { translate } from '../../host/aero-translate-port'
import { isRefusedForGood, unsentText } from './aero-phone-sender'
import { aeroPhoneLine } from './aero-phone-text'

/** The oldest are dropped first; they stay in the app's inbox. */
const MAX_UNSENT = 20

/** Notes for the owner's phone. `send` throws when it could not, and then the note waits for `retry`. */
export function createAeroPhoneNotes(send: (text: string) => Promise<void>) {
  let unsent: { title: string; text: string }[] = []
  /** Raised by `clear`: what began before it may be meant for another owner's bot. */
  let round = 0
  return {
    /** Says whose words these are: a title could read like one of Aero's own results. */
    note: async (title: string, body: string): Promise<void> => {
      const note = {
        title,
        text: `${translate('aero.phone.fromAgent', 'Note from an agent')}: ${aeroPhoneLine(title)}\n${aeroPhoneLine(body)}`
      }
      const started = round
      await send(note.text).catch(() => {
        if (round === started) {
          unsent = [...unsent, note].slice(-MAX_UNSENT)
        }
      })
    },
    /** Throws while one still cannot be sent; one that Telegram will never take is named instead. */
    retry: async (): Promise<void> => {
      const started = round
      for (const note of unsent) {
        if (round !== started) {
          return
        }
        try {
          await send(note.text)
        } catch (error) {
          if (!isRefusedForGood(error)) {
            throw error
          }
          if (round !== started) {
            return
          }
          await send(unsentText([note.title]))
        }
        unsent = unsent.filter((entry) => entry !== note)
      }
    },
    clear: (): void => {
      round += 1
      unsent = []
    }
  }
}
