import { translate } from '../../host/aero-translate-port'
import type { AeroPhonePlace } from './aero-phone-lists'
import { aeroPhoneLine, aeroPhoneQuote } from './aero-phone-text'

const MAX_QUESTION = 4000

export type AeroPhoneQuestion = {
  place: AeroPhonePlace
  question: string
  /** Aborted by Stop, by another bot or owner, and when the setting is turned off. */
  signal: AbortSignal
}

export type AeroPhoneAskDeps = {
  /** True as well when the controls cannot be read. */
  stopped: () => Promise<boolean>
  onControlChange: (listener: () => void) => () => void
  /** One paid answer with no tools, inside the dollar budgets. */
  answer: (question: AeroPhoneQuestion) => Promise<string>
}

/** Questions from the owner, one at a time: each one spends quota. */
export function createAeroPhoneAsk({ stopped, onControlChange, answer }: AeroPhoneAskDeps) {
  let asking: AbortController | null = null

  const stoppedText = () =>
    translate('aero.phone.askStopped', 'Aero is stopped, so nothing was asked.')

  async function reply(
    place: AeroPhonePlace,
    question: string,
    controller: AbortController,
    say: (text: string) => Promise<void>
  ): Promise<string> {
    const { signal } = controller
    const project = aeroPhoneLine(place.name, 80)
    let halted = await stopped()
    if (halted) {
      return stoppedText()
    }
    const unwatch = onControlChange(() => {
      void stopped().then((now) => {
        if (now) {
          halted = true
          controller.abort(new Error('Aero was stopped'))
        }
      })
    })
    try {
      await say(translate('aero.phone.asking', 'Asking about {{project}}…', { project }))
      const said = await answer({ place, question, signal })
      signal.throwIfAborted()
      return `${translate('aero.phone.askAnswer', 'Answer from an agent, not from Aero ({{project}})', { project })}:\n${aeroPhoneQuote(said)}`
    } catch (error) {
      return halted
        ? stoppedText()
        : translate('aero.phone.askFailed', 'No answer: {{reason}}', {
            reason: aeroPhoneLine(error instanceof Error ? error.message : String(error), 600)
          })
    } finally {
      unwatch()
    }
  }

  return {
    /** `say` may fail; `finish` gets the result, unless the question was cancelled meanwhile. */
    ask: async (
      place: AeroPhonePlace,
      question: string,
      say: (text: string) => Promise<void>,
      finish: (text: string) => Promise<void>
    ): Promise<void> => {
      if (asking) {
        return finish(
          translate('aero.phone.askBusy', 'Another question is still being answered. Wait for it.')
        )
      }
      if (question.length > MAX_QUESTION) {
        return finish(translate('aero.phone.askLong', 'That question is too long.'))
      }
      const controller = new AbortController()
      asking = controller
      try {
        const text = await reply(place, question, controller, (words) =>
          say(words).catch(() => undefined)
        )
        // Otherwise `cancel` ran.
        if (asking === controller) {
          await finish(text)
        }
      } finally {
        if (asking === controller) {
          asking = null
        }
      }
    },
    /** Its answer is for nobody now. */
    cancel: (): void => {
      const controller = asking
      asking = null
      controller?.abort(new Error('Cancelled'))
    }
  }
}
