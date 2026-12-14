import { open, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

/**
 * AeroFortress's own records of a delivered pull request (autopilot_eval.rs `pick_verified_sha` and
 * `merge_basis`). They live in its personal constellation folder, outside every repository, so nobody
 * who can write a board or a repo can forge the commit a human's Merge trusts. Read-only, schema
 * validated, tolerant of keys this reader does not know. Only a missing file is an empty store: an
 * unreadable or malformed one refuses the merge (autopilot_merge.rs `load_at`).
 */
export const AERO_NO_VERIFIED_RECORD =
  'the commit AeroFortress verified for this pull request is not on record; merge it on GitHub'
export const AERO_FORGED_VERIFIED_SHA =
  'the commit written on this card is not the one AeroFortress verified for its pull request, so it cannot be merged from here; merge it on GitHub'

const MAX_RECORD_FILE_BYTES = 64 * 1024 * 1024
/**
 * AeroFortress clamps a run's limit to 480 minutes (`max_run_minutes`, autopilot_dispatch.rs) and verifies
 * and pushes after it, so a `running` record older than that plus an hour belongs to a process that died
 * (AeroFortress only clears such records at its own startup, `recover_interrupted_at`).
 */
const STALE_RUN_MS = (480 + 60) * 60_000
const OPEN_AERO = 'if no run is active, opening AeroFortress once clears it'
const FULL_SHA = /^[0-9a-f]{40}$/i

const Run = lazyZodSchema(() =>
  z.object({
    ws: z.string(),
    card: z.string(),
    pr: z.string(),
    status: z.string().optional(),
    started_at: z.string().optional(),
    branch: z.string().optional(),
    verification: z
      .object({ head: z.string().optional(), tampered: z.boolean().optional() })
      .optional()
  })
)
const Merge = lazyZodSchema(() =>
  z.object({
    ws: z.string(),
    card: z.string(),
    pr_url: z.string(),
    branch: z.string().optional(),
    base_branch: z.string().optional(),
    verified_sha: z.string().optional(),
    base_sha: z.string().optional(),
    merge: z.object({ state: z.string().optional() }).optional()
  })
)
const Quarantine = lazyZodSchema(() => z.record(z.string(), z.string()))

export type AeroExternalDeliveryTarget = {
  card: string
  pr: string
  branch: string
  /** The card's own copy of the verified commit; it only counts when a record agrees with it. */
  cardVerifiedSha: string
}

export type AeroVerifiedDelivery = {
  /** The AeroFortress workspace id of the matched record. */
  ws: string
  verifiedSha: string
  /** The commit the run was cut from, when the ledger names one. */
  baseSha?: string
  /** The branch AeroFortress queued the merge against, when its ledger names one. */
  baseBranch?: string
  /** AeroFortress's merge executor still owns the PR (`pending` or `merging`). */
  queued: boolean
}

const unreadable = (file: string, why: string) =>
  new Error(`${basename(file)} ${why}; nothing is merged blind`)

/**
 * autopilot_merge.rs `load_at`: a missing (or empty) file is an empty store, and nothing else is.
 * A file that cannot be read, is too large or does not parse is an error, never "no record".
 */
async function readJsonFile(file: string): Promise<unknown> {
  let text: string
  try {
    if ((await stat(file)).size > MAX_RECORD_FILE_BYTES) {
      throw unreadable(file, 'is too large to read')
    }
    const handle = await open(file, 'r')
    try {
      text = await handle.readFile('utf8')
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error instanceof Error && error.message.endsWith('nothing is merged blind')
      ? error
      : unreadable(
          file,
          `could not be read (${error instanceof Error ? error.message : String(error)})`
        )
  }
  if (text.trim() === '') {
    return undefined
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw unreadable(
      file,
      `does not parse (${error instanceof Error ? error.message : String(error)})`
    )
  }
}

/**
 * The entries of one record file. An entry that names this card and PR but does not fit the schema is
 * an error rather than dropped (it may be the very record that says what to merge); other damaged
 * entries concern other deliveries and are skipped.
 */
async function readItems<Item>(
  file: string,
  key: 'runs' | 'merges',
  item: z.ZodType<Item>,
  concerns: (entry: Record<string, unknown>) => boolean
): Promise<Item[]> {
  const document = await readJsonFile(file)
  if (document === undefined) {
    return []
  }
  const entries = z.record(z.string(), z.unknown()).safeParse(document)
  const list = entries.success ? entries.data[key] : undefined
  if (!Array.isArray(list)) {
    throw unreadable(file, `has no ${key} list`)
  }
  return list.flatMap((entry: unknown) => {
    const one = item.safeParse(entry)
    if (one.success) {
      return [one.data]
    }
    const loose = z.record(z.string(), z.unknown()).safeParse(entry)
    if (loose.success && concerns(loose.data)) {
      throw unreadable(file, 'has a record of this delivery that does not parse')
    }
    return []
  })
}

/** autopilot_dispatch.rs `quarantine_reason`: an unreadable list quarantines every workspace. */
async function quarantineReason(
  constellationDirectory: string,
  ws: string
): Promise<string | undefined> {
  const file = join(constellationDirectory, 'autopilot-quarantine.json')
  try {
    const document = await readJsonFile(file)
    return document === undefined ? undefined : Quarantine.parse(document)[ws]
  } catch (error) {
    return `the quarantine list is unreadable (${error instanceof Error ? error.message : String(error)})`
  }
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
  target: AeroExternalDeliveryTarget,
  now: number = Date.now()
): Promise<AeroVerifiedDelivery> {
  if (target.pr === '') {
    throw new Error(AERO_NO_VERIFIED_RECORD)
  }
  const [merges, runs] = await Promise.all([
    readItems(
      join(constellationDirectory, 'autopilot-merges.json'),
      'merges',
      Merge,
      (entry) => entry.card === target.card && entry.pr_url === target.pr
    ),
    readItems(
      join(constellationDirectory, 'autopilot-runs.json'),
      'runs',
      Run,
      (entry) => entry.card === target.card && entry.pr === target.pr
    )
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
  const ws = (ledger[0] ?? history[0]).ws
  const quarantined = await quarantineReason(constellationDirectory, ws)
  if (quarantined !== undefined) {
    throw new Error(
      `the workspace is quarantined in AeroFortress (${quarantined}); clear it there first`
    )
  }
  for (const run of runs.filter((r) => r.ws === ws && r.status === 'running')) {
    const started = Date.parse(run.started_at ?? '')
    if (Number.isNaN(started)) {
      throw new Error(
        `an AeroFortress Autopilot run is marked running on this repository and its start time is unreadable, so it cannot be told from a live run; merge when it ends (${OPEN_AERO})`
      )
    }
    // an older record is a run that died with its process, not one in progress
    if (now - started <= STALE_RUN_MS) {
      throw new Error(
        `an AeroFortress Autopilot run is active on this repository; merge when it ends (${OPEN_AERO})`
      )
    }
  }
  const baseSha = ledger.find((m) => FULL_SHA.test(m.base_sha ?? ''))?.base_sha
  const baseBranch = ledger.find((m) => (m.base_branch ?? '').trim() !== '')?.base_branch?.trim()
  return {
    ws,
    verifiedSha: recorded[0].toLowerCase(),
    ...(baseSha ? { baseSha: baseSha.toLowerCase() } : {}),
    ...(baseBranch ? { baseBranch } : {}),
    queued: ['pending', 'merging'].includes(ledger[0]?.merge?.state ?? '')
  }
}
