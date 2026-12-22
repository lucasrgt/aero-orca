import type { Translate } from '@/i18n/use-translate'
import type {
  AeroPipelinePhaseProgress,
  AeroPipelineProgress,
  AeroPipelineReading,
  AeroPipelineStatus
} from '../../../../../shared/aero/aero-pipeline-progress'

const MINUTE = 60_000
/** AeroFortress calls a running run with no sign of life for this long stale. */
const STALE_AFTER = 10 * MINUTE
const FINISHED_SHOWN = 10 * MINUTE
const UNFINISHED_SHOWN = 24 * 60 * MINUTE

/** Nothing ever deletes the file, so an old run must not sit above every chat forever. */
export function aeroPipelineWorthShowing(reading: AeroPipelineReading, now: number): boolean {
  if (reading.updatedAt === null || (!reading.run && !reading.error)) {
    return false
  }
  const settled = reading.run?.status === 'done' || reading.run?.status === 'aborted'
  return now - reading.updatedAt < (settled ? FINISHED_SHOWN : UNFINISHED_SHOWN)
}

export function aeroPipelineStale(reading: AeroPipelineReading, now: number): boolean {
  return (
    reading.run?.status === 'running' &&
    reading.updatedAt !== null &&
    now - reading.updatedAt > STALE_AFTER
  )
}

export function aeroPipelineCurrentPhase(
  run: AeroPipelineProgress
): AeroPipelinePhaseProgress | undefined {
  return (
    run.phases.find((phase) => phase.status === 'running' || phase.status === 'blocked') ??
    run.phases.find((phase) => phase.status === 'pending')
  )
}

export function aeroPipelineStatusLabel(status: AeroPipelineStatus, t: Translate): string {
  switch (status) {
    case 'running':
      return t('aero.pipeline.running', 'running')
    case 'done':
      return t('aero.pipeline.done', 'finished')
    case 'blocked':
      return t('aero.pipeline.blocked', 'blocked')
    case 'skipped':
      return t('aero.pipeline.skipped', 'skipped')
    case 'aborted':
      return t('aero.pipeline.aborted', 'aborted')
    case 'pending':
      return t('aero.pipeline.pending', 'pending')
  }
}
