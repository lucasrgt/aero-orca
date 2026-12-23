import { translate } from '../../host/aero-translate-port'
import { isRefusedForGood, unsentText } from './aero-phone-sender'
import { aeroPhoneLine } from './aero-phone-text'

/** The oldest are dropped first; they stay in the app's inbox. */
const MAX_UNSENT = 20

type Post = { title: string; text: string; threadId?: number }

/** Messages for the owner's phone. `send` throws when it could not, and then the message waits for `retry`. */
export function createAeroPhoneNotes(send: (text: string, threadId?: number) => Promise<void>) {
  let unsent: Post[] = []
  /** Raised by `clear`: what began before it may be meant for another owner's bot. */
  let round = 0
  const post = async (message: Post): Promise<void> => {
    const started = round
    await send(message.text, message.threadId).catch(() => {
      if (round === started) {
        unsent = [...unsent, message].slice(-MAX_UNSENT)
      }
    })
  }
  return {
    post,
    /** Says whose words these are: a title could read like one of Aero's own results. */
    note: (title: string, body: string): Promise<void> =>
      post({
        title,
        text: `${translate('aero.phone.fromAgent', 'Note from an agent')}: ${aeroPhoneLine(title)}\n${aeroPhoneLine(body)}`
      }),
    /** Throws while one still cannot be sent; one that Telegram will never take is named instead. */
    retry: async (): Promise<void> => {
      const started = round
      for (const note of unsent) {
        if (round !== started) {
          return
        }
        try {
          await send(note.text, note.threadId)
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
