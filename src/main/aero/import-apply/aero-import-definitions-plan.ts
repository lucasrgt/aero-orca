import { BOT_NAME_MAX_LENGTH, NewBotNameSchema } from '../../../shared/bot-types'
import { BOT_PROJECT_MAX_LENGTH, BotProjectSchema } from '../../../shared/bots/bot-project-groups'
import { normalizeRuntimePathForComparison } from '../../../shared/file-access/cross-platform-path'
import type { ImportedProject } from './aero-import-apply-mapping'
import type { AutomationPlan, BotPlan } from './aero-import-definitions-plan-file'
import {
  classifyAeroAgent,
  classifyAeroRoutine,
  CONFIDENTIAL_REASON,
  LOOPS_REASON
} from './aero-import-definitions-classify'
import {
  readAeroRepoDefinitions,
  stagedDefinitionSources,
  type AeroRepoDefinitions
} from './aero-import-definitions'

export type DefinitionOutcome = {
  name: string
  /** `import`: the apply writes it (or did). */
  status: 'import' | 'skipped'
  reason?: string
  notes?: string[]
  /** The Orca name it gets, when it differs from the Aero name. */
  orcaName?: string
}
export type RepoDefinitionsReport = {
  sourceId: string
  name: string
  confidential: boolean
  routines: DefinitionOutcome[]
  loops: DefinitionOutcome[]
  agents: DefinitionOutcome[]
  issues: string[]
}

export type DefinitionsPlan = {
  automations: AutomationPlan[]
  bots: BotPlan[]
  report: RepoDefinitionsReport[]
}

const skipped = (name: string, reason: string): DefinitionOutcome => ({
  name,
  status: 'skipped',
  reason
})

function reportFor(repo: AeroRepoDefinitions, rest: Partial<RepoDefinitionsReport>) {
  return {
    sourceId: repo.sourceId,
    name: repo.name,
    confidential: repo.confidential,
    routines: [],
    loops: repo.loops.map((name) =>
      skipped(name, repo.confidential ? CONFIDENTIAL_REASON : LOOPS_REASON)
    ),
    agents: [],
    issues: repo.issues.map((issue) => `${issue.path}: ${issue.reason}`),
    ...rest
  } satisfies RepoDefinitionsReport
}

/** What an import would do with one repository's definitions, before any project is known: stage and inspect. */
export function reportAeroRepoDefinitions(repo: AeroRepoDefinitions): RepoDefinitionsReport {
  const routines = repo.routines.map((routine) => {
    const verdict = classifyAeroRoutine(routine, repo.confidential)
    return 'skip' in verdict
      ? skipped(routine.name, verdict.skip)
      : { name: routine.name, status: 'import' as const, notes: verdict.notes }
  })
  const agents = repo.agents.map((agent) => {
    const verdict = classifyAeroAgent(agent, repo.confidential)
    return 'skip' in verdict
      ? skipped(agent.name, verdict.skip)
      : { name: agent.name, status: 'import' as const, notes: verdict.notes }
  })
  return reportFor(repo, { routines, agents })
}

/** The report a stage keeps in its receipt, read back from the files it just copied. */
export async function reportStagedAeroDefinitions(
  stage: string,
  projects: Parameters<typeof stagedDefinitionSources>[1],
  stores?: ReadonlyMap<string, string>
): Promise<RepoDefinitionsReport[]> {
  const sources = stagedDefinitionSources(stage, projects, stores)
  return (await Promise.all(sources.map(readAeroRepoDefinitions))).map(reportAeroRepoDefinitions)
}

/** A name nobody holds yet, compared in any case: `taken` gains the winner. */
function freeName(taken: Set<string>, wanted: string, qualified: string, limit: number): string {
  let name = wanted.slice(0, limit).trim()
  for (let n = 1; taken.has(name.toLowerCase()); n += 1) {
    // The counter must survive the length limit, or two long names would never differ.
    const suffix = n === 1 ? '' : ` ${n}`
    name = `${qualified.slice(0, limit - suffix.length).trim()}${suffix}`
  }
  taken.add(name.toLowerCase())
  return name
}

/** `<project>/<agent>`, trimmed from the project side to Orca's name length. */
function botName(project: string, agent: string): string {
  const room = BOT_NAME_MAX_LENGTH - agent.length - 1
  return `${project.slice(0, Math.max(room, 1)).trim()}/${agent}`.slice(0, BOT_NAME_MAX_LENGTH)
}

const folderKey = (folder: string | null) =>
  folder === null ? null : normalizeRuntimePathForComparison(folder)

type PlanNames = { automations: Set<string>; bots: Set<string> }

function planRoutines(
  repo: AeroRepoDefinitions,
  project: Required<Pick<ImportedProject, 'repoId' | 'repoPath' | 'path'>> & { display: string },
  report: RepoDefinitionsReport,
  names: PlanNames,
  plan: DefinitionsPlan
) {
  for (const routine of repo.routines) {
    const outcome = report.routines.find((entry) => entry.name === routine.name)
    const verdict = classifyAeroRoutine(routine, false)
    if (!outcome || 'skip' in verdict) {
      continue
    }
    const name = freeName(
      names.automations,
      routine.name,
      `${routine.name} (${project.display})`,
      256
    )
    // A slug written as `[a]` is a list to a reader, though Aero keeps the brackets.
    const listed = routine.slugs.map((slug) => slug.replace(/^\[|\]$/g, '').trim()).filter(Boolean)
    const slugs = listed.length > 0 ? `\n\nContext slugs: ${listed.join(', ')}` : ''
    plan.automations.push({
      sourceId: repo.sourceId,
      repoId: project.repoId,
      repoPath: project.repoPath,
      name,
      prompt: `${routine.mission}${slugs}`,
      agent: verdict.agent,
      schedule: verdict.schedule,
      ...(verdict.extraAgentArgs ? { extraAgentArgs: verdict.extraAgentArgs } : {})
    })
    outcome.orcaName = name
    if (project.path !== project.repoPath) {
      outcome.notes = [...(outcome.notes ?? []), `runs from the project root ${project.repoPath}`]
    }
  }
}

function planBots(
  repo: AeroRepoDefinitions,
  display: string,
  report: RepoDefinitionsReport,
  names: PlanNames,
  plan: DefinitionsPlan
) {
  for (const agent of repo.agents) {
    const outcome = report.agents.find((entry) => entry.name === agent.name)
    const verdict = classifyAeroAgent(agent, false)
    if (!outcome || 'skip' in verdict) {
      continue
    }
    const name = freeName(
      names.bots,
      botName(display, agent.name),
      botName(display, `${agent.name} ${repo.sourceId}`),
      BOT_NAME_MAX_LENGTH
    )
    const project = display.slice(0, BOT_PROJECT_MAX_LENGTH).trim()
    if (
      !NewBotNameSchema.safeParse(name).success ||
      !BotProjectSchema.min(1).safeParse(project).success
    ) {
      Object.assign(outcome, {
        status: 'skipped',
        reason: 'The bot name or project is not valid in Orca'
      })
      delete outcome.notes
      continue
    }
    plan.bots.push({
      sourceId: repo.sourceId,
      name,
      agent: verdict.agent,
      project,
      soul: agent.persona,
      ...(verdict.launch ? { launch: verdict.launch } : {})
    })
    outcome.orcaName = name
  }
}

function blockAll(report: RepoDefinitionsReport, reason: string) {
  for (const outcome of [...report.routines, ...report.agents]) {
    if (outcome.status === 'import') {
      Object.assign(outcome, { status: 'skipped', reason })
      delete outcome.notes
    }
  }
}

/**
 * Each definition stays attached to its own repository. A folder that two workspaces share is read
 * once, and an Orca name nobody else holds is chosen for every automation and bot.
 */
export function planAeroDefinitions(
  repos: readonly AeroRepoDefinitions[],
  projects: readonly ImportedProject[]
): DefinitionsPlan {
  const plan: DefinitionsPlan = { automations: [], bots: [], report: [] }
  const names: PlanNames = { automations: new Set(), bots: new Set() }
  const seenFolders = new Map<string, string>()
  for (const repo of repos) {
    const report = reportAeroRepoDefinitions(repo)
    plan.report.push(report)
    if (repo.confidential) {
      continue
    }
    const project = projects.find((entry) => entry.sourceId === repo.sourceId)
    const key = folderKey(repo.folder)
    const twin = key === null ? undefined : seenFolders.get(key)
    if (twin) {
      blockAll(report, `Same folder as workspace ${twin}, which carries these definitions`)
      continue
    }
    if (!project?.repoPath) {
      blockAll(report, 'The project is not part of the import')
      continue
    }
    if (key !== null) {
      seenFolders.set(key, repo.sourceId)
    }
    const display = project.name ?? repo.name
    planRoutines(repo, { ...project, repoPath: project.repoPath, display }, report, names, plan)
    planBots(repo, display, report, names, plan)
  }
  return plan
}
