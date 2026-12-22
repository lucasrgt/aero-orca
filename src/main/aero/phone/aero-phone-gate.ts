import type { TelegramUpdate } from '../../telegram/telegram-api-types'
import type { TelegramBotCredential } from '../../telegram/telegram-credential-store'
import { readAeroPhoneChoice } from './aero-phone-choice'

/** True when Aero took the update, so no agent and no other person's chat may see it. */
export type AeroPhoneGate = (
  cred: Pick<TelegramBotCredential, 'telegramBotId' | 'ownerUserId'>,
  update: TelegramUpdate
) => Promise<boolean>

const MAX_HOLD_MS = 20_000

let gate: AeroPhoneGate | null = null
let coming: { arrived: Promise<void>; arrive: () => void } | null = null

/** Desktop only, before its Telegram host starts: the gate is set later, along with the window. */
export function expectAeroPhoneGate(): void {
  if (!gate) {
    const { promise, resolve } = Promise.withResolvers<void>()
    coming = { arrived: promise, arrive: resolve }
  }
}

/** The desktop app sets this; a headless runtime keeps upstream's Telegram as it is. */
export function setAeroPhoneGate(next: AeroPhoneGate | null): void {
  gate = next
  coming?.arrive()
  coming = null
}

/** Throws while Aero cannot answer for its bot yet: the poller tries again and never lets the update past. */
export async function passAeroPhoneGate(
  cred: Parameters<AeroPhoneGate>[0],
  update: TelegramUpdate,
  holdMs = MAX_HOLD_MS
): Promise<boolean> {
  const held = coming
  if (held) {
    if ((await readAeroPhoneChoice())?.telegramBotId !== cred.telegramBotId) {
      return false
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      held.arrived,
      new Promise<void>((resolve) => (timer = setTimeout(resolve, holdMs)))
    ])
    clearTimeout(timer)
    if (!gate) {
      throw new Error('Aero is still starting, so its Telegram bot cannot answer yet')
    }
  }
  return gate ? gate(cred, update) : false
}
