/** A connected Telegram bot whose owner has paired. */
export type AeroPhoneBot = { telegramBotId: string; botUsername: string }

export type AeroPhoneState = {
  bots: AeroPhoneBot[]
  /** The bot that answers Aero commands; null while off. */
  chosen: string | null
}

export type AeroPhoneApi = {
  get: () => Promise<AeroPhoneState>
  /** Null turns it off. */
  choose: (telegramBotId: string | null) => Promise<AeroPhoneState>
}
