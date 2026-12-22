import { aeroRadarStopBlock, type AeroRadarBlock } from '../../../shared/aero/radar/aero-radar-gate'
import { aeroRadarReportSection } from '../../../shared/aero/radar/aero-radar-report'
import type { AeroRadarSettings } from '../../../shared/aero/radar/aero-radar-settings'
import { radarLine } from '../../../shared/aero/radar/aero-radar-text'
import type {
  AeroRadarFinding,
  AeroRadarRound,
  AeroRadarTree
} from '../../../shared/aero/radar/aero-radar-tree'
import type { AeroUnattendedClaude } from '../autonomy/aero-unattended-claude'
import type { AeroRadarServices } from './aero-radar'
import type { AeroRadarRunnable, AeroRadarTask } from './aero-radar-round'
import { appendAeroRadarReport } from './aero-radar-store'

const WATCH_MS = 5_000
/** Of the watch: the credit is looked at every 30 seconds, and read again every 5 minutes. */
const CREDIT_EVERY = 6
const REFRESH_EVERY = 60
/** The quota may be unreadable for this many looks in a row before the round is given up. */
const UNREADABLE_LOOKS = 4

export type AeroRadarRun = {
  services: AeroRadarServices
  settings: AeroRadarSettings
  controller: AbortController
  manual: boolean
  account: AeroUnattendedClaude
  origin: AeroRadarRunnable['origin']
  target: AeroRadarFinding | undefined
  task: AeroRadarTask
  round: AeroRadarRound
  /** The weekly reset the round started under. */
  resetsAt: number
  isOn: () => boolean
  /** Keeps how the round ended, also when the file does not take it. */
  remember: (round: AeroRadarRound) => void
  change: (apply: (tree: AeroRadarTree) => AeroRadarTree) => Promise<void>
}

export const aeroRadarMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Ends a round whose permission or credit goes away while it runs. */
function watch(run: AeroRadarRun): () => void {
  const { services, controller, manual, account } = run
  let looks = 0
  let unreadable = 0
  const permission = async (): Promise<AeroRadarBlock | null> => {
    if (services.quitting() || (!manual && !run.isOn())) {
      return { code: 'inactive' }
    }
    return (await services.control()).stop.engaged ? { code: 'stopped' } : null
  }
  const credit = async (): Promise<AeroRadarBlock | null> => {
    const now = services.now().getTime()
    const { reading } = await account.refresh(now)
    return aeroRadarStopBlock(await services.control(), reading, run.resetsAt, manual, now)
  }
  const unclear = (): AeroRadarBlock => ({ code: 'no-reading' })
  const look = async (withCredit: boolean) => {
    // Controls that cannot be read allow nothing, so they stop the round at once.
    const gone = await permission().catch((): AeroRadarBlock => ({ code: 'stopped' }))
    const block = gone ?? (withCredit ? await credit().catch(unclear) : null)
    if (withCredit) {
      unreadable = block?.code === 'no-reading' ? unreadable + 1 : 0
    }
    if (block && (block.code !== 'no-reading' || unreadable >= UNREADABLE_LOOKS)) {
      controller.abort(new Error(`blocked:${block.code}`))
    }
  }
  return services.every(WATCH_MS, () => {
    looks += 1
    if (looks % REFRESH_EVERY === 0) {
      services.refreshUsage()
    }
    void look(looks % CREDIT_EVERY === 0)
  })
}

function dayOf(at: Date): string {
  return [at.getFullYear(), at.getMonth() + 1, at.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
}

/** The paid call and its answer; resolves with what could not be saved, or null. */
export async function runAeroRadarRound(run: AeroRadarRun): Promise<string | null> {
  const { services, settings, controller, task, round } = run
  const endWatch = watch(run)
  const finish = async (
    outcome: Partial<AeroRadarRound>,
    apply: (tree: AeroRadarTree) => AeroRadarTree
  ): Promise<string | null> => {
    const ended = { ...round, at: services.now().toISOString(), ...outcome }
    run.remember(ended)
    return run
      .change((tree) => {
        const next = apply(tree)
        return { ...next, rounds: [...next.rounds.filter(({ id }) => id !== ended.id), ended] }
      })
      .then(() => null, aeroRadarMessage)
  }
  try {
    const { answer, costUsd } = await services.model({
      prompt: task.prompt,
      task: task.task,
      model: settings.model,
      minutes: settings.max_round_minutes,
      env: run.account.env,
      signal: controller.signal
    })
    controller.signal.throwIfAborted()
    const now = services.now()
    const result = task.read(answer, now)
    let kept = result.found
    const unsaved = await finish(
      { cost_usd: costUsd, finding_count: kept.length, error: '' },
      (tree) => {
        const applied = result.apply(tree)
        kept = applied.kept
        return applied.tree
      }
    )
    // The report is written also when the tree took nothing, so a paid answer is not lost.
    const section = aeroRadarReportSection({
      at: now,
      origin: run.origin,
      target: run.target,
      found: kept,
      board: result.board,
      settings
    })
    const unreported = await appendAeroRadarReport(
      services.dataDirectory,
      dayOf(now),
      section
    ).then(() => null, aeroRadarMessage)
    return unsaved ?? unreported
  } catch (error) {
    const reason: unknown = controller.signal.aborted ? controller.signal.reason : error
    return finish(
      { error: radarLine(aeroRadarMessage(reason), 300) || 'no-answer' },
      (tree) => tree
    )
  } finally {
    endWatch()
  }
}
