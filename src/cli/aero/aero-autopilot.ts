import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { verifyAeroAutopilotCandidate } from '../../main/aero/autopilot/aero-autopilot-verify'
import type { CommandHandler } from '../dispatch/dispatch'
import { assertAeroLocalExecution } from './aero-local-only'

const Bindings = z
  .array(
    z.strictObject({
      index: z.number().int().min(1).max(12),
      test_path: z.string().min(1).max(512),
      test_name: z.string().min(1).max(200)
    })
  )
  .max(24)

export const AERO_AUTOPILOT_HANDLERS: Record<string, CommandHandler> = {
  'aero autopilot verify': async ({ flags, cwd }) => {
    assertAeroLocalExecution(
      flags,
      'orca aero autopilot verify',
      'it executes the local repository policy in a temporary checkout'
    )
    const required = (name: string): string => {
      const value = flags.get(name)
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`--${name} requires a value`)
      }
      return value
    }
    const base = flags.get('base')
    if (base !== undefined && typeof base !== 'string') {
      throw new Error('--base requires a Git revision')
    }
    const bindingsFile = resolve(cwd, required('bindings'))
    const bindings = Bindings.parse(JSON.parse(await readFile(bindingsFile, 'utf8')))
    const result = await verifyAeroAutopilotCandidate({
      path: resolve(cwd, required('path')),
      board: required('board'),
      card: required('card'),
      branch: required('branch'),
      base,
      bindings
    })
    console.log(JSON.stringify(result, null, 2))
    if (!result.fully_proven) {
      process.exitCode = 1
    }
  }
}
