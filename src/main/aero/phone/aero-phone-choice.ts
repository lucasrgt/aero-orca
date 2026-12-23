import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'

const ChoiceSchema = lazyZodSchema(() =>
  z.object({ telegramBotId: z.string().min(1), ownerUserId: z.string().regex(/^\d+$/) }).nullable()
)
export type AeroPhoneChoice = { telegramBotId: string; ownerUserId: string }

export const isSameAeroPhoneChoice = (
  one: AeroPhoneChoice | null,
  other: AeroPhoneChoice
): boolean => one?.telegramBotId === other.telegramBotId && one.ownerUserId === other.ownerUserId

const choicePath = (): string => join(aeroUserDataPath(), 'aero-phone.json')

/** Off unless a bot was chosen; throws when that cannot be told. The bot's token stays in upstream's sealed store. */
export async function readAeroPhoneChoice(): Promise<AeroPhoneChoice | null> {
  let raw: string
  try {
    raw = await readFile(choicePath(), 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
  try {
    return ChoiceSchema.parse(JSON.parse(raw))
  } catch {
    throw new Error('Aero on Telegram could not read its setting. Choose the bot again in Settings')
  }
}

export function saveAeroPhoneChoice(choice: AeroPhoneChoice | null): Promise<void> {
  return writePluginFileAtomically(choicePath(), `${JSON.stringify(choice)}\n`, { mode: 0o600 })
}
