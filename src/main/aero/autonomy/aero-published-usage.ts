// The verified weekly reading, left by the app for `orca aero mcp`: the ceilings and credit windows
// apply to a triage an agent asks for, and only the app can read and verify the Claude quota.
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import {
  AERO_USAGE_STALE_MS,
  aeroClaudeWeeklyReading,
  type AeroAutonomyReading
} from '../../../shared/aero/aero-autonomy-control'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { readGuardedFile } from '../aero-workspace-files'
import { openAeroAutonomyDirectory } from './aero-autonomy-store'

const USAGE_FILE = 'usage.json'
const PublishedUsage = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    updatedAt: z.number().finite(),
    /** The Claude home the reading was verified for; a judge run must use this very one. */
    configDir: z.string(),
    reading: z.discriminatedUnion('known', [
      z.strictObject({ known: z.literal(false), reason: z.string() }),
      z.strictObject({
        known: z.literal(true),
        usedPct: z.number().finite(),
        resetsAt: z.number().finite(),
        weekStartsAt: z.number().finite(),
        accountId: z.string(),
        sessionExhausted: z.boolean()
      })
    ])
  })
)
export type AeroPublishedUsage = { configDir: string; reading: AeroAutonomyReading }
type Binding = {
  binding: { route: string; accountId: string | null; key: string; configDir: string }
  assertReading: (limits: ProviderRateLimits | null) => void
}

const unknown = (reason: string): AeroPublishedUsage => ({
  configDir: '',
  reading: { known: false, reason }
})

/** The weekly reading of the account Claude launches with now, unknown unless it is provably that one. */
export function verifiedAeroClaudeReading(
  { binding, assertReading }: Binding,
  limits: ProviderRateLimits | null,
  now: number
): AeroAutonomyReading {
  assertReading(limits)
  return aeroClaudeWeeklyReading(
    limits,
    now,
    binding.route === 'account' && binding.accountId
      ? binding.accountId
      : { key: binding.key, system: true }
  )
}

/** Keeps the file current with the app's own readings; it never asks for one. Returns the publisher. */
export function createAeroUsagePublisher(
  dataDirectory: string,
  current: () => Promise<Binding & { limits: ProviderRateLimits | null }>,
  now: () => number = Date.now
): () => Promise<void> {
  let queue: Promise<void> = Promise.resolve()
  let publishedKey: string | undefined
  let last = ''
  const publish = async (): Promise<void> => {
    let usage: AeroPublishedUsage
    let updatedAt = now()
    let key = ''
    try {
      const bound = await current()
      key = bound.binding.key
      // A read in flight or one that failed says nothing new; the last good one ages out by itself.
      if (bound.limits?.status !== 'ok' && key === publishedKey) {
        return
      }
      usage = {
        configDir: bound.binding.configDir,
        reading: verifiedAeroClaudeReading(bound, bound.limits, now())
      }
      updatedAt = bound.limits?.updatedAt ?? updatedAt
    } catch (error) {
      usage = unknown(error instanceof Error ? error.message : String(error))
    }
    const comparable = JSON.stringify([usage, usage.reading.known && updatedAt])
    if (comparable === last) {
      return
    }
    const directory = await openAeroAutonomyDirectory(dataDirectory)
    await directory.assertRoot()
    await writePluginFileAtomically(
      join(directory.root, USAGE_FILE),
      JSON.stringify({ version: 1, updatedAt, ...usage }),
      { mode: 0o600 }
    )
    last = comparable
    publishedKey = key
  }
  return () => {
    queue = queue.then(publish).catch((error: unknown) => {
      console.warn('[aero] could not publish the Claude usage reading:', error)
    })
    return queue
  }
}

/** What the app last published; anything missing, damaged or old reads as unknown, never as free. */
export async function readAeroPublishedUsage(
  dataDirectory: string,
  now: number
): Promise<AeroPublishedUsage> {
  const parent = await realpath(dataDirectory)
  const read = await readGuardedFile(parent, join(parent, 'aero-autonomy', USAGE_FILE))
  if (read.status !== 'read') {
    return unknown('Aero Orca has not published a Claude usage reading; open the app')
  }
  let usage
  try {
    usage = PublishedUsage.parse(JSON.parse(read.text))
  } catch {
    return unknown('The published Claude usage reading is damaged')
  }
  if (usage.updatedAt > now + 60_000 || now - usage.updatedAt > AERO_USAGE_STALE_MS) {
    return unknown('Claude usage is stale; bring Aero Orca to the front to refresh it')
  }
  return { configDir: usage.configDir, reading: usage.reading }
}
