import { access, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { AutomationCreateInput } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import { normalizeRuntimePathForComparison } from '../../../shared/file-access/cross-platform-path'
import type { Repo } from '../../../shared/repository/repo-types'
import type { BotCreateParams } from '../../../shared/rpc-contract/bots-params'
import { composeWorktreeId } from '../../../shared/worktree/id'
import {
  DEFINITIONS_PLAN_FILE,
  DEFINITIONS_RECEIPT_FILE,
  DefinitionsPlanFileSchema
} from './aero-import-definitions-plan-file'

/** A deterministic failure must not retry on every launch forever. */
const MAX_ATTEMPTS = 3

export type DefinitionsAdoptionDeps = {
  repos: () => readonly Repo[]
  automations: () => readonly { name: string; projectId: string }[]
  /**
   * Orca's own automation store, so the record is built and checked as `orca automations create`
   * builds it. It settles only once the state is on disk: a receipt never says `created` before.
   */
  createAutomation: (input: AutomationCreateInput, repo: Repo) => Promise<{ id: string }>
  bots: () => readonly Pick<Bot, 'id' | 'name'>[]
  /** Throws when bots are turned off or blocked on this host. */
  assertBotsEnabled: () => void
  /** Orca's own bot controller: the home, SOUL.md, folder workspace and record, as `orca bot create` makes them. */
  createBot: (params: BotCreateParams) => Promise<Pick<Bot, 'id'>>
  endBotFirstRun: (botId: string) => Promise<void>
}

const OutcomeSchema = z.object({
  kind: z.enum(['automation', 'bot']),
  name: z.string(),
  status: z.enum(['created', 'already-imported', 'project-unavailable', 'skipped', 'failed']),
  /** The Orca id of what this import created, so a retry knows it was made. */
  id: z.string().optional(),
  reason: z.string().optional()
})
type Outcome = z.infer<typeof OutcomeSchema>

const receiptSchema = z.object({
  status: z.enum(['complete', 'incomplete']),
  attempts: z.number(),
  results: z.array(OutcomeSchema).optional()
})
/** What an earlier attempt settled: the owner may have deleted it since, and a retry must not bring it back. */
const isSettled = (outcome: Outcome) =>
  outcome.status === 'created' || outcome.status === 'already-imported'
const outcomeKey = (outcome: Pick<Outcome, 'kind' | 'name'>) => `${outcome.kind}:${outcome.name}`
const samePath = (a: string, b: string) =>
  normalizeRuntimePathForComparison(a) === normalizeRuntimePathForComparison(b)
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )
const failure = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function createAutomations(
  plans: z.infer<typeof DefinitionsPlanFileSchema>['automations'],
  deps: DefinitionsAdoptionDeps,
  settled: ReadonlySet<string>
): Promise<Outcome[]> {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const outcomes: Outcome[] = []
  for (const plan of plans) {
    const base = { kind: 'automation' as const, name: plan.name }
    if (settled.has(outcomeKey(base))) {
      continue
    }
    const repo = deps.repos().find((entry) => entry.id === plan.repoId)
    if (!repo) {
      outcomes.push({ ...base, status: 'project-unavailable' })
    } else if (!samePath(repo.path, plan.repoPath)) {
      outcomes.push({
        ...base,
        status: 'project-unavailable',
        reason: 'The project now points at another folder'
      })
    } else if (
      deps.automations().some((entry) => entry.name === plan.name && entry.projectId === repo.id)
    ) {
      outcomes.push({ ...base, status: 'already-imported' })
    } else {
      try {
        const automation = await deps.createAutomation(
          {
            name: plan.name,
            prompt: plan.prompt,
            agentId: plan.agent,
            ...(plan.extraAgentArgs ? { extraAgentArgs: plan.extraAgentArgs } : {}),
            projectId: repo.id,
            workspaceMode: 'existing',
            workspaceId: composeWorktreeId(repo.id, repo.path),
            timezone,
            rrule: plan.schedule,
            dtstart: Date.now(),
            // An import never arms a schedule: the owner enables the ones they want.
            enabled: false
          },
          repo
        )
        outcomes.push({ ...base, status: 'created', id: automation.id })
      } catch (error) {
        outcomes.push({ ...base, status: 'failed', reason: failure(error) })
      }
    }
  }
  return outcomes
}

async function createBots(
  plans: z.infer<typeof DefinitionsPlanFileSchema>['bots'],
  deps: DefinitionsAdoptionDeps,
  settled: ReadonlySet<string>
): Promise<Outcome[]> {
  const pending = plans.filter((plan) => !settled.has(outcomeKey({ kind: 'bot', name: plan.name })))
  if (pending.length === 0) {
    return []
  }
  try {
    deps.assertBotsEnabled()
  } catch (error) {
    return pending.map((plan) => ({
      kind: 'bot' as const,
      name: plan.name,
      status: 'skipped' as const,
      reason: failure(error)
    }))
  }
  const outcomes: Outcome[] = []
  for (const plan of pending) {
    const base = { kind: 'bot' as const, name: plan.name }
    const existing = deps
      .bots()
      .find((entry) => entry.name.toLowerCase() === plan.name.toLowerCase())
    try {
      if (existing) {
        // An earlier launch may have made it and stopped before the first run ended.
        await deps.endBotFirstRun(existing.id)
        outcomes.push({ ...base, status: 'already-imported', id: existing.id })
        continue
      }
      const bot = await deps.createBot({
        name: plan.name,
        agent: plan.agent,
        project: plan.project,
        soul: plan.soul,
        ...(plan.launch ? { launch: plan.launch } : {}),
        skipKickoff: true
      })
      // The soul arrives written, so the bot has no first-run setup to do.
      await deps.endBotFirstRun(bot.id)
      outcomes.push({ ...base, status: 'created', id: bot.id })
    } catch (error) {
      outcomes.push({ ...base, status: 'failed', reason: failure(error) })
    }
  }
  return outcomes
}

/**
 * Turns the plan `import apply` left in the profile into disabled automations and bots, through
 * Orca's own stores. It runs on the first open, retries what failed up to three times, and never
 * recreates what exists.
 */
export async function adoptStagedAeroDefinitions(
  profile: string,
  deps: DefinitionsAdoptionDeps
): Promise<void> {
  const planPath = join(profile, DEFINITIONS_PLAN_FILE)
  const receiptPath = join(profile, DEFINITIONS_RECEIPT_FILE)
  if (!(await exists(planPath))) {
    return
  }
  let attempts = 0
  let earlierResults: Outcome[] = []
  if (await exists(receiptPath)) {
    const earlier = receiptSchema.safeParse(JSON.parse(await readFile(receiptPath, 'utf8')))
    if (
      !earlier.success ||
      earlier.data.status === 'complete' ||
      earlier.data.attempts >= MAX_ATTEMPTS
    ) {
      return
    }
    attempts = earlier.data.attempts
    earlierResults = (earlier.data.results ?? []).filter(isSettled)
  }
  const settled = new Set(earlierResults.map(outcomeKey))
  const record = async (body: Record<string, unknown>) => {
    // Written aside then renamed: a crash mid-write never leaves a half receipt.
    const pending = `${receiptPath}.${process.pid}.tmp`
    await writeFile(
      pending,
      JSON.stringify({ schema: 1, attempts: attempts + 1, ...body }, null, 2),
      {
        mode: 0o600
      }
    )
    await rename(pending, receiptPath)
  }
  try {
    const plan = DefinitionsPlanFileSchema.parse(JSON.parse(await readFile(planPath, 'utf8')))
    const results = [
      ...earlierResults,
      ...(await createAutomations(plan.automations, deps, settled)),
      ...(await createBots(plan.bots, deps, settled))
    ]
    const failed = results.filter(
      (result) => result.status === 'failed' || result.status === 'skipped'
    )
    await record({
      status: failed.length > 0 ? 'incomplete' : 'complete',
      recordedAt: new Date().toISOString(),
      results
    })
  } catch (error) {
    await record({
      status: 'incomplete',
      recordedAt: new Date().toISOString(),
      results: earlierResults,
      error: failure(error)
    })
  }
}
