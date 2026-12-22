import { aeroFailure, type AeroParseResult } from './aero-parse-result'
import { AeroPipelineAttestFileSchema, AeroPipelineRunFileSchema } from './aero-pipeline'
import { parseAeroTomlDocument } from './aero-toml-document'

/** The `error` of files past these limits: the main process parses them, and the strip lists every entry. */
export const AERO_PIPELINE_TOO_LARGE = 'too-large'
export const AERO_PIPELINE_MAX_BYTES = 512 * 1024
const MAX_ENTRIES = 2000

const AERO_PIPELINE_STATUSES = [
  'pending',
  'running',
  'done',
  'blocked',
  'skipped',
  'aborted'
] as const

export type AeroPipelineStatus = (typeof AERO_PIPELINE_STATUSES)[number]
/** What the proof ledger says of a sensor or criterion; `pending` when it says nothing. */
export type AeroPipelineVerdict = 'pass' | 'fail' | 'pending'

export type AeroPipelinePhaseProgress = {
  title: string
  status: AeroPipelineStatus
  /** Only the user can pass this phase's gate. */
  human: boolean
  steps: { title: string; status: AeroPipelineStatus }[]
  sensors: { label: string; verdict: AeroPipelineVerdict }[]
}

export type AeroPipelineProgress = {
  id: string
  /** The run's intent, else its pipeline's name. */
  title: string
  status: AeroPipelineStatus
  reason: string
  /** When the run last signed itself alive (epoch ms), or null when it never did. */
  heartbeat: number | null
  phases: AeroPipelinePhaseProgress[]
  criteria: { statement: string; verdict: AeroPipelineVerdict }[]
}

export type AeroPipelineReading = {
  /** Whether the project has AeroFortress data at all; without it there is nothing to watch. */
  present: boolean
  run: AeroPipelineProgress | null
  /** The later of the run's heartbeat and the file's own write time (epoch ms). */
  updatedAt: number | null
  /** Why a pipeline file that exists could not be read, or `AERO_PIPELINE_TOO_LARGE`. */
  error: string | null
}

export type AeroPipelineApi = {
  read: (input: { path: string }) => Promise<AeroPipelineReading>
}

function status(value: string): AeroPipelineStatus {
  return AERO_PIPELINE_STATUSES.find((known) => known === value.trim().toLowerCase()) ?? 'pending'
}

/**
 * The active run joined to its proof ledger. As pipeline.rs does, a ledger of another run proves
 * nothing here; one that cannot be read leaves every verdict pending.
 */
export function parseAeroPipelineProgress(
  runRaw: string,
  ledgerRaw: string | null
): AeroParseResult<AeroPipelineProgress> {
  if (runRaw.length + (ledgerRaw?.length ?? 0) > AERO_PIPELINE_MAX_BYTES) {
    return aeroFailure(AERO_PIPELINE_TOO_LARGE)
  }
  const parsed = parseAeroTomlDocument(runRaw, AeroPipelineRunFileSchema)
  if (!parsed.ok) {
    return parsed
  }
  const { run, phase, criteria } = parsed.value
  const entries = phase.reduce(
    (total, entry) => total + 1 + entry.step.length + entry.sensor.length,
    criteria.length
  )
  if (entries > MAX_ENTRIES) {
    return aeroFailure(AERO_PIPELINE_TOO_LARGE)
  }
  const ledger =
    ledgerRaw === null ? null : parseAeroTomlDocument(ledgerRaw, AeroPipelineAttestFileSchema)
  const proofs = ledger?.ok && ledger.value.run_id === run.id ? ledger.value.attest : []
  const verdicts = new Map<string, AeroPipelineVerdict>()
  for (const proof of proofs) {
    const key = `${proof.phase}\0${proof.sensor}`
    if (!verdicts.has(key)) {
      verdicts.set(key, proof.ok ? 'pass' : 'fail')
    }
  }
  const verdict = (phaseId: string, id: string): AeroPipelineVerdict =>
    verdicts.get(`${phaseId}\0${id}`) ?? 'pending'
  const heartbeat = Date.parse(run.heartbeat)
  return {
    ok: true,
    value: {
      id: run.id,
      title: run.intent || run.name,
      status: status(run.status),
      reason: run.reason,
      heartbeat: Number.isNaN(heartbeat) ? null : heartbeat,
      phases: phase.map((entry) => ({
        title: entry.title || entry.id,
        status: status(entry.status),
        human: entry.gate === 'human',
        steps: entry.step.map((step) => ({
          title: step.title || step.id,
          status: status(step.status)
        })),
        sensors: entry.sensor.map((sensor) => ({
          label: sensor.label || sensor.id,
          verdict: verdict(entry.id, sensor.id)
        }))
      })),
      criteria: criteria.map((entry) => ({
        statement: entry.statement || entry.id,
        verdict: verdict('criteria', entry.id)
      }))
    }
  }
}
