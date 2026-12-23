import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { aeroUserDataPath } from '../data-store/aero-data-store-file'
import { isSameAeroPhoneChoice, type AeroPhoneChoice } from './aero-phone-choice'

const Memory = lazyZodSchema(() =>
  z.object({
    telegramBotId: z.string(),
    ownerUserId: z.string(),
    /** The project `/routines`, `/agents` and `/ask` are about; null is every project. */
    project: z.string().nullable(),
    /** False until the windows already at their threshold when this bot was chosen were set aside. */
    quotaSeen: z.boolean(),
    /** By quota window: when it ends, and whether nothing about it is left to send. */
    quota: z.record(z.string(), z.object({ until: z.number(), sent: z.boolean() }))
  })
)
export type AeroPhoneMemory = z.infer<typeof Memory>

const memoryPath = (): string => join(aeroUserDataPath(), 'aero-phone-memory.json')

async function load(choice: AeroPhoneChoice): Promise<AeroPhoneMemory> {
  let raw = ''
  try {
    raw = await readFile(memoryPath(), 'utf8')
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error
    }
  }
  let saved: AeroPhoneMemory | null = null
  try {
    saved = Memory.parse(JSON.parse(raw))
  } catch {
    // Missing or damaged: starting again sets aside what is at its threshold, so nothing repeats.
  }
  if (saved && isSameAeroPhoneChoice(saved, choice)) {
    return saved
  }
  const { telegramBotId, ownerUserId } = choice
  return {
    telegramBotId,
    ownerUserId,
    project: null,
    quotaSeen: false,
    // What another bot's owner was still to be told is not for this one.
    quota: Object.fromEntries(
      Object.entries(saved?.quota ?? {}).map(([key, { until }]) => [key, { until, sent: true }])
    )
  }
}

/** What outlives a restart for the chosen bot and its owner; another choice starts with none of it. */
export function createAeroPhoneMemory(current: () => AeroPhoneChoice | null) {
  let held: { choice: AeroPhoneChoice; memory: Promise<AeroPhoneMemory> } | null = null
  let writing: Promise<void> = Promise.resolve()
  return {
    /** One object per choice: change it, then `save` it. */
    of: async (choice: AeroPhoneChoice): Promise<AeroPhoneMemory> => {
      if (!isSameAeroPhoneChoice(current(), choice)) {
        throw new Error('Another Telegram bot was chosen')
      }
      if (held && isSameAeroPhoneChoice(held.choice, choice)) {
        return held.memory
      }
      const own = { choice, memory: writing.catch(() => undefined).then(() => load(choice)) }
      held = own
      own.memory.catch(() => {
        if (held === own) {
          held = null
        }
      })
      return own.memory
    },
    /** Does nothing for a choice that is no longer the current one. */
    save: async (memory: AeroPhoneMemory): Promise<void> => {
      if (!isSameAeroPhoneChoice(held?.choice ?? null, memory)) {
        return
      }
      const text = `${JSON.stringify(memory)}\n`
      writing = writing
        .catch(() => undefined)
        .then(() => writePluginFileAtomically(memoryPath(), text, { mode: 0o600 }))
      return writing
    }
  }
}
export type AeroPhoneMemories = ReturnType<typeof createAeroPhoneMemory>
