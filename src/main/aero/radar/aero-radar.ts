import { randomUUID } from 'node:crypto'
import {
  aeroRadarSpendBlock,
  type AeroRadarBlock
} from '../../../shared/aero/radar/aero-radar-gate'
import { aeroRadarHeat, aeroRadarRanking } from '../../../shared/aero/radar/aero-radar-heat'
import { aeroRadarRoundKind, aeroRadarToday } from '../../../shared/aero/radar/aero-radar-next-work'
import type {
  AeroRadarImportPlan,
  AeroRadarState
} from '../../../shared/aero/radar/aero-radar-panel'
import {
  aeroRadarPilotRefusal,
  decideAeroRadarPilot,
  type AeroRadarPilotDecision
} from '../../../shared/aero/radar/aero-radar-pilot'
import { radarLine } from '../../../shared/aero/radar/aero-radar-text'
import {
  decideAeroRadarFinding,
  emptyAeroRadarTree,
  type AeroRadarDecision,
  type AeroRadarRound,
  type AeroRadarTree
} from '../../../shared/aero/radar/aero-radar-tree'
import type { AeroAutonomyControl } from '../../../shared/aero/aero-autonomy-control'
import type { AeroUnattendedClaude, AeroUnattendedUsage } from '../autonomy/aero-unattended-claude'
import { AeroRadarImport } from './aero-radar-import'
import { lookAtAeroRadar } from './aero-radar-look'
import type { AeroRadarModelInput } from './aero-radar-model'
import { aeroRadarPilotPath } from './aero-radar-pilot'
import { AeroRadarPermission } from './aero-radar-permission'
import { aeroRadarTask, type AeroRadarRunnable } from './aero-radar-round'
import { aeroRadarMessage, runAeroRadarRound } from './aero-radar-run'
import { changeAeroRadarTree, listAeroRadarReports, readAeroRadarTree } from './aero-radar-store'

export type AeroRadarServices = {
  dataDirectory: string
  /** Where pilots are written, each in a folder of its own. */
  pilots: string
  /** AeroFortress's personal `constellation` folder; it is only read. */
  aeroFortress: string
  now: () => Date
  control: () => Promise<AeroAutonomyControl>
  /** The quota, without preparing a launch. */
  usage: (now: number) => Promise<AeroUnattendedUsage>
  bind: () => Promise<AeroUnattendedClaude>
  refreshUsage: () => void
  /** Rejects while the dollar budgets allow no new run. */
  assertSpend: () => Promise<void>
  model: (
    input: AeroRadarModelInput
  ) => Promise<{ answer: Record<string, unknown>; costUsd: number | null }>
  /** Runs `task` every `ms`, one at a time; answers what ends it. */
  every: (ms: number, task: () => Promise<void>) => () => void
  quitting: () => boolean
  changed: () => void
}

const TICK_MS = 60_000

type Current = {
  manual: boolean
  controller: AbortController
  /** Null while it is only being decided whether a round may start. */
  work: { origin: AeroRadarRunnable['origin']; target: string; title: string | null } | null
  roundId: string
}

const accountBlock = (error: unknown): AeroRadarBlock => ({
  code: 'account',
  detail: radarLine(aeroRadarMessage(error), 300)
})

/** One round at a time, scheduled while the Radar is on or started by the owner. */
export class AeroRadar {
  private readonly permission: AeroRadarPermission
  private readonly imports: AeroRadarImport
  /** This session's rounds: neither a failed write nor an edited file gives their allowance back. */
  private readonly rounds = new Map<string, AeroRadarRound>()
  private current: Current | null = null
  private problem: string | null = null
  private endTicks: (() => void) | undefined

  constructor(private readonly services: AeroRadarServices) {
    this.imports = new AeroRadarImport(services.dataDirectory, services.aeroFortress)
    this.permission = new AeroRadarPermission(services.dataDirectory, services.now, () => {
      if (this.current && !this.current.manual && !this.permission.isOn()) {
        this.stop('blocked:inactive')
      }
      this.endTicks?.()
      this.endTicks = this.permission.schedulesWork()
        ? services.every(TICK_MS, () => this.tick())
        : undefined
      services.changed()
    })
  }

  async save(settings: unknown): Promise<void> {
    await this.permission.save(settings).finally(this.services.changed)
  }

  /** Off ends any round, also one the owner started. */
  async setActive(active: boolean): Promise<void> {
    if (!active) {
      this.stop('blocked:inactive')
    }
    await this.permission.setActive(active).finally(this.services.changed)
  }

  resume(): Promise<void> {
    return this.permission.resume()
  }

  stop(reason = 'stopped'): void {
    this.current?.controller.abort(new Error(reason))
  }

  async tick(): Promise<void> {
    if (this.current || !this.permission.isOn() || this.services.quitting()) {
      return
    }
    try {
      await this.start(false)
    } catch (error) {
      this.report(aeroRadarMessage(error))
    }
  }

  private report(problem: string | null): void {
    if (problem !== this.problem) {
      this.problem = problem
      this.services.changed()
    }
  }

  private async change(apply: (tree: AeroRadarTree) => AeroRadarTree): Promise<void> {
    await changeAeroRadarTree(this.services.dataDirectory, apply)
    this.problem = null
  }

  private look(saved: AeroRadarTree, pilotOf?: string) {
    return lookAtAeroRadar(saved, this.rounds, this.permission, this.services.now(), pilotOf)
  }

  private async spendBlock(
    manual: boolean,
    usage: (now: number) => Promise<AeroUnattendedUsage>
  ): Promise<{ block: AeroRadarBlock | null; resetsAt: number }> {
    const now = this.services.now().getTime()
    try {
      const current = await usage(now)
      const control = await this.services.control()
      const credit = aeroRadarSpendBlock(control, current, this.permission.settings, manual, now)
      const dollars = (): AeroRadarBlock => ({ code: 'dollars' })
      return {
        block: credit ?? (await this.services.assertSpend().then(() => null, dollars)),
        resetsAt: current.reading.known ? current.reading.resetsAt : now
      }
    } catch (error) {
      const { stop } = await this.services.control()
      return { block: stop.engaged ? { code: 'stopped' } : accountBlock(error), resetsAt: now }
    }
  }

  /** Answers why no round started; a round goes on after this resolves. Only the owner's own press
   *  names a finding to write a pilot of, so no scheduled round ever does. */
  async start(manual: boolean, pilotOf?: string): Promise<AeroRadarBlock | null> {
    await this.permission.load()
    if (this.current) {
      return { code: 'running' }
    }
    const current: Current = { manual, controller: new AbortController(), work: null, roundId: '' }
    this.current = current
    let running: Promise<string | null> | null = null
    try {
      const saved = await readAeroRadarTree(this.services.dataDirectory)
      const { tree, work, target, paceBlock } = this.look(saved, pilotOf)
      const early = paceBlock(manual) ?? (await this.spendBlock(manual, this.services.usage)).block
      if (early || work.origin === 'wait') {
        return early
      }
      if (work.origin === 'pilot' && (!target || aeroRadarPilotRefusal(target))) {
        return { code: 'pilot-unfit' }
      }
      current.work = {
        origin: work.origin,
        target: target?.id ?? '',
        title: target?.title ?? null
      }
      this.services.changed()
      const account = await this.services.bind().catch(accountBlock)
      if ('code' in account) {
        return account
      }
      const { settings } = this.permission
      const task = aeroRadarTask(settings, tree, work, this.services.now(), this.services.pilots)
      const round: AeroRadarRound = {
        id: randomUUID(),
        at: this.services.now().toISOString(),
        kind: aeroRadarRoundKind(work.origin),
        origin: work.origin,
        target: target?.id ?? '',
        finding_count: 0,
        cost_usd: null,
        error: 'interrupted',
        manual
      }
      current.roundId = round.id
      // Written before anything is spent: a file that takes no result must not cost a round.
      let taken: AeroRadarBlock | null = null
      await this.change((latest) => {
        // Another start may have taken the day's pilot since the tree was read.
        taken = pilotOf === undefined ? null : this.look(latest, pilotOf).paceBlock(manual)
        return taken ? latest : { ...latest, rounds: [...latest.rounds, round] }
      })
      if (taken) {
        return taken
      }
      // The last look before spending: the Stop, the switch or the quota may have changed meanwhile.
      const last = await this.spendBlock(manual, account.refresh)
      const off =
        current.controller.signal.aborted ||
        this.services.quitting() ||
        (!manual && !this.permission.isOn()) ||
        (work.origin === 'pilot' && !this.permission.settings.pilots_enabled)
      if (last.block || off) {
        await this.change((now) => ({
          ...now,
          rounds: now.rounds.filter(({ id }) => id !== round.id)
        }))
        return last.block ?? { code: 'inactive' }
      }
      this.rounds.set(round.id, round)
      running = runAeroRadarRound({
        services: this.services,
        settings,
        controller: current.controller,
        manual,
        account,
        origin: work.origin,
        target,
        task,
        round,
        resetsAt: last.resetsAt,
        permission: this.permission,
        remember: (ended) => this.rounds.set(ended.id, ended),
        change: (apply) => this.change(apply)
      })
      void running.catch(aeroRadarMessage).then((problem) => {
        this.current = null
        this.problem = problem
        this.services.changed()
      })
      return null
    } finally {
      if (!running) {
        this.current = null
        if (current.work) {
          this.services.changed()
        }
      }
    }
  }

  async decide(id: string, decision: AeroRadarDecision, note: string): Promise<void> {
    await this.change((tree) =>
      decideAeroRadarFinding(tree, id, decision, note, this.services.now().toISOString())
    )
    this.services.changed()
  }

  async decidePilot(id: string, decision: AeroRadarPilotDecision, note: string): Promise<void> {
    await this.change((tree) =>
      decideAeroRadarPilot(tree, id, decision, note, this.services.now().toISOString())
    )
    this.services.changed()
  }

  async pilotPath(id: string): Promise<string> {
    const { findings } = await readAeroRadarTree(this.services.dataDirectory)
    const pilot = findings.find((finding) => finding.id === id)?.pilot
    return aeroRadarPilotPath(this.services.pilots, pilot?.folder ?? '')
  }

  previewImport(): Promise<AeroRadarImportPlan | null> {
    return this.imports.preview()
  }

  async applyImport(plan: string): Promise<number> {
    const added = await this.imports.apply(plan, (apply) => this.change(apply))
    this.services.changed()
    return added
  }

  async state(): Promise<AeroRadarState> {
    await this.permission.load()
    const { settings, damaged, waitsForResume } = this.permission
    const { dataDirectory } = this.services
    const saved = await readAeroRadarTree(dataDirectory).catch(aeroRadarMessage)
    const treeError = typeof saved === 'string' ? saved : null
    const readable = typeof saved === 'string' ? emptyAeroRadarTree() : saved
    const { tree, work, target, paceBlock } = this.look(readable)
    const blockOf = async (manual: boolean, pace = paceBlock) =>
      treeError
        ? null
        : (pace(manual) ?? (await this.spendBlock(manual, this.services.usage)).block)
    const ranks = new Map(
      aeroRadarRanking(tree, settings).map(([finding], index) => [finding.id, index + 1])
    )
    return {
      settings,
      settingsDamaged: damaged,
      active: this.permission.isOn(),
      waitsForResume,
      running: this.current?.work ? { ...this.current.work, manual: this.current.manual } : null,
      next: { origin: work.origin, title: target?.title ?? null },
      blocked: await blockOf(false),
      manualBlocked: await blockOf(true),
      pilotBlocked: await blockOf(true, this.look(readable, '').paceBlock),
      today: aeroRadarToday(tree.rounds, this.services.now()),
      last: tree.rounds.findLast(({ id }) => !id || id !== this.current?.roundId) ?? null,
      treeError,
      problem: this.problem,
      findings: tree.findings.map((finding) => ({
        ...finding,
        heat: aeroRadarHeat(finding, settings),
        rank: ranks.get(finding.id) ?? null
      })),
      reports: await listAeroRadarReports(dataDirectory)
    }
  }
}
