import type { TelegramUpdate } from '../../telegram/telegram-api-types'
import type { TelegramBotCredential } from '../../telegram/telegram-credential-store'

/** True when Aero took the update, so no agent and no other person's chat may see it. */
export type AeroPhoneGate = (
  cred: Pick<TelegramBotCredential, 'telegramBotId' | 'ownerUserId'>,
  update: TelegramUpdate
) => Promise<boolean>

let gate: AeroPhoneGate | null = null

/** The desktop app sets this; a headless runtime keeps upstream's Telegram as it is. */
export function setAeroPhoneGate(next: AeroPhoneGate | null): void {
  gate = next
}

export const passAeroPhoneGate: AeroPhoneGate = async (cred, update) =>
  gate ? gate(cred, update) : false
