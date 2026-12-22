import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'
import type { AeroPhoneChoice } from './aero-phone-desk'

const ChoiceSchema = lazyZodSchema(() =>
  z.object({ telegramBotId: z.string().min(1), ownerUserId: z.string().regex(/^\d+$/) }).nullable()
)
const choicePath = (): string => join(aeroUserDataPath(), 'aero-phone.json')

/** Off unless a bot was chosen. The bot's token stays in upstream's sealed store. */
export async function readAeroPhoneChoice(): Promise<AeroPhoneChoice | null> {
  return readFile(choicePath(), 'utf8')
    .then((raw) => ChoiceSchema.parse(JSON.parse(raw)))
    .catch(() => null)
}

export function saveAeroPhoneChoice(choice: AeroPhoneChoice | null): Promise<void> {
  return writePluginFileAtomically(choicePath(), `${JSON.stringify(choice)}\n`, { mode: 0o600 })
}
