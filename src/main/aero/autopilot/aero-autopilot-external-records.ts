import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

/**
 * AeroFortress's own records of a delivered pull request (autopilot_eval.rs `pick_verified_sha` and
 * `merge_basis`). They live in its personal constellation folder, outside every repository, so nobody
 * who can write a board or a repo can forge the commit a human's Merge trusts. Read-only, schema
 * validated, tolerant of keys this reader does not know.
 */
export const AERO_NO_VERIFIED_RECORD =
  'the commit AeroFortress verified for this pull request is not on record; merge it on GitHub'
export const AERO_FORGED_VERIFIED_SHA =
  'the commit written on this card is not the one AeroFortress verified for its pull request, so it cannot be merged from here; merge it on GitHub'

const MAX_RECORD_FILE_BYTES = 64 * 1024 * 1024
const FULL_SHA = /^[0-9a-f]{40}$/i

const Run = z.object({
  ws: z.string().optional(),
  card: z.string(),
  pr: z.string(),
  branch: z.string().optional(),
  verification: z
    .object({ head: z.string().optional(), tampered: z.boolean().optional() })
    .optional()
})
const Merge = z.object({
  ws: z.string().optional(),
  card: z.string(),
  pr_url: z.string(),
  branch: z.string().optional(),
  base_branch: z.string().optional(),
  verified_sha: z.string().optional(),
  base_sha: z.string().optional(),
  merge: z.object({ state: z.string().optional() }).optional()
})

export type AeroExternalDeliveryTarget = {
  card: string
  pr: string
  branch: string
  /** The card's own copy of the verified commit; it only counts when a record agrees with it. */
  cardVerifiedSha: string
}

export type AeroVerifiedDelivery = {
  verifiedSha: string
  /** The branch AeroFortress queued the merge against, when its ledger names one. */
  baseBranch?: string
  /** AeroFortress's merge executor still owns the PR (`pending` or `merging`). */
  queued: boolean
}

/** A missing, oversized, unreadable or malformed file is no record at all. */
async function readJsonFile(file: string): Promise<unknown> {
  try {
    if ((await stat(file)).size > MAX_RECORD_FILE_BYTES) {
      return undefined
    }
    const handle = await open(file, 'r')
    try {
      return JSON.parse(await handle.readFile('utf8'))
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
}

async function readItems<Item>(
  file: string,
  key: 'runs' | 'merges',
  item: z.ZodType<Item>
): Promise<Item[]> {
  const parsed = z.record(z.string(), z.unknown()).safeParse(await readJsonFile(file))
  const entries = parsed.success ? parsed.data[key] : undefined
  if (!Array.isArray(entries)) {
    return []
  }
  return entries.flatMap((entry: unknown) => {
    const one = item.safeParse(entry)
    return one.success ? [one.data] : []
  })
}

const sameBranch = (recorded: string | undefined, branch: string) =>
  recorded === undefined || recorded === '' || recorded === branch

/**
 * The commit AeroFortress verified for the card's PR, from its merge ledger and run history only.
 * The newest matching record wins (a ledger entry first, as AeroFortress does); `ws`, the AeroFortress
 * workspace id, is not compared because card ids are a slug plus a hash and the PR URL is exact. A run
 * whose verification saw tampering names no trusted commit. Refuses, saying why, when there is no
 * record or the card's own copy of the commit disagrees with every record.
 */
export async function readAeroFortressVerifiedDelivery(
  constellationDirectory: string,
  target: AeroExternalDeliveryTarget
): Promise<AeroVerifiedDelivery> {
  if (target.pr === '') {
    throw new Error(AERO_NO_VERIFIED_RECORD)
  }
  const [merges, runs] = await Promise.all([
    readItems(join(constellationDirectory, 'autopilot-merges.json'), 'merges', Merge),
    readItems(join(constellationDirectory, 'autopilot-runs.json'), 'runs', Run)
  ])
  const ledger = merges
    .filter(
      (m) => m.card === target.card && m.pr_url === target.pr && sameBranch(m.branch, target.branch)
    )
    .toReversed()
  const history = runs
    .filter(
      (r) =>
        r.card === target.card &&
        r.pr === target.pr &&
        sameBranch(r.branch, target.branch) &&
        r.verification?.tampered !== true
    )
    .toReversed()
  const recorded = [
    ...ledger.map((m) => m.verified_sha ?? ''),
    ...history.map((r) => r.verification?.head ?? '')
  ].filter((sha) => FULL_SHA.test(sha))
  if (recorded.length === 0) {
    throw new Error(AERO_NO_VERIFIED_RECORD)
  }
  const claimed = target.cardVerifiedSha.toLowerCase()
  if (FULL_SHA.test(claimed) && !recorded.some((sha) => sha.toLowerCase() === claimed)) {
    throw new Error(AERO_FORGED_VERIFIED_SHA)
  }
  const baseBranch = ledger.find((m) => (m.base_branch ?? '').trim() !== '')?.base_branch?.trim()
  return {
    verifiedSha: recorded[0].toLowerCase(),
    ...(baseBranch ? { baseBranch } : {}),
    queued: ['pending', 'merging'].includes(ledger[0]?.merge?.state ?? '')
  }
}
