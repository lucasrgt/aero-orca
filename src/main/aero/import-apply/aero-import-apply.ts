import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { copyPath } from '../../../shared/copy-path'
import { getRuntimeMetadataPath } from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { z } from 'zod'
import { aeroImportPathsOverlap } from '../aero-import-snapshot'
import { mutateAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import {
  mapAeroAutonomyGrants,
  mapAeroUiLanguage,
  type GrantPlan,
  type ImportedProject
} from './aero-import-apply-mapping'
import { replaceAeroDataStoreEntries } from '../data-store/aero-data-store-mapping'
import { readAeroRepoDefinitions, stagedDefinitionSources } from './aero-import-definitions'
import { planAeroDefinitions } from './aero-import-definitions-plan'
import { DEFINITIONS_PLAN_FILE } from './aero-import-definitions-plan-file'
import { planAeroAutonomySettings } from './aero-import-autonomy-settings'
import { writeAeroAutonomySettings } from './aero-import-autonomy-write'
import { planAeroDataStores } from './aero-import-stores'
import { maskAeroMcpEnv, planAeroMcpServers } from './aero-import-mcp-mapping'
import { MCP_PLAN_FILE } from './aero-import-mcp-plan-file'

export const AERO_APPLY_RECEIPT = 'aero-migration-apply-receipt.json'

const STAYS_IN_AEROFORTRESS = [
  'Telegram pairing and the GitHub token are never imported; keep them in AeroFortress',
  'Suggest level, morning digest, per-card approvals and the cloud window routine are not ported; automatic runs start OFF, so turn them on per project in the Autonomy tab; the autonomySettings list says, setting by setting, what was carried, converted or skipped',
  'Run, decision, budget and credit history is archival only, preserved under source-profile',
  'SOUL.md is a snapshot only under source-profile; nothing reads it in Orca',
  'AeroFortress built-in skills: not imported (they rely on AeroFortress tools); personal Claude skills in ~/.claude/skills are already shared',
  'The stop state and the temporary cap start fresh; the weekly and free-window budgets come from the credit reserve (see autonomySettings)',
  'Routines and specialists become DISABLED automations and bots when Aero Orca first opens (see aero-definitions-receipt.json): enable the automations you want in Orca (enabling may run the most recent missed occurrence). Loops, confidential routines and specialists, and the skills or agents a routine names are not imported'
]

const stageReceipt = z.object({
  schema: z.literal(1),
  status: z.literal('staged'),
  createdAt: z.string(),
  projects: z.array(
    z.object({
      id: z.string(),
      sourceId: z.string(),
      name: z.string().optional(),
      externalStore: z.boolean().optional(),
      repoId: z.string().optional(),
      folder: z.string().optional()
    })
  )
})
const dataFile = z.looseObject({
  settings: z.record(z.string(), z.unknown()).optional()
})
const catalog = z.object({
  repos: z.array(z.object({ id: z.string(), path: z.string() }))
})

export type AeroImportApplyOptions = {
  stage: string
  profile: string
  dryRun: boolean
  /** Profile folders that belong to another app and must never be written. */
  refusedProfiles: readonly string[]
  /** True when an Orca process holds the profile folder; the caller decides how to tell. */
  isProfileRunning: (profile: string) => Promise<boolean>
}

const readText = (path: string) => readFile(path, 'utf8').catch(() => null)
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false
  )

/** The real location of a path that may not exist yet: its deepest existing ancestor, resolved, plus the rest. */
async function canonicalPath(path: string): Promise<string> {
  const target = resolve(path)
  const real = await realpath(target).catch(() => null)
  if (real) {
    return real
  }
  const parent = dirname(target)
  return parent === target ? target : join(await canonicalPath(parent), basename(target))
}

async function assertStageUnopened(options: AeroImportApplyOptions, stage: string) {
  if (await exists(join(stage, 'MIGRATION_FAILED.txt'))) {
    throw new Error('The stage is incomplete (MIGRATION_FAILED.txt); stage again')
  }
  if (
    (await exists(join(stage, 'aero-adoption-receipt.json'))) ||
    (await exists(getRuntimeMetadataPath(stage))) ||
    (await options.isProfileRunning(stage))
  ) {
    throw new Error(
      'This stage was opened by an app, so it is no longer the staged copy; stage again with `orca aero import stage`'
    )
  }
}

async function assertTargetFree(options: AeroImportApplyOptions, stage: string, profile: string) {
  const target = await canonicalPath(profile)
  for (const refused of options.refusedProfiles) {
    if (aeroImportPathsOverlap(target, await canonicalPath(refused))) {
      throw new Error("Refusing to write into upstream Orca's profile; Aero Orca uses its own")
    }
  }
  if (aeroImportPathsOverlap(await realpath(stage), target)) {
    throw new Error('The target profile must be outside the stage folder')
  }
  if (await options.isProfileRunning(profile)) {
    throw new Error('Aero Orca is running on this profile; close it before applying the import')
  }
  const entry = await stat(profile).catch(() => null)
  if (entry && !entry.isDirectory()) {
    throw new Error('The target profile is not a folder')
  }
  if (entry && (await readdir(profile)).length > 0) {
    throw new Error(
      'The target profile is not empty; the import only builds a fresh profile. Move or delete it first'
    )
  }
  return entry !== null
}

async function readStage(stage: string) {
  const receiptText = await readText(join(stage, 'aero-migration-receipt.json'))
  const dataText = await readText(join(stage, 'orca-data.json'))
  if (receiptText === null || dataText === null) {
    throw new Error('--stage must name an aero-rehearsal folder made by `orca aero import stage`')
  }
  const receipt = stageReceipt.parse(JSON.parse(receiptText))
  const repos = catalog.parse(JSON.parse(dataText)).repos
  const projects: ImportedProject[] = []
  for (const project of receipt.projects) {
    const repo = repos.find((entry) => entry.id === (project.repoId ?? project.id))
    if (repo && project.folder) {
      // Orca looks a grant up by the folder holding the project's autopilot policy, not by the git top level.
      const path = await realpath(project.folder).catch(() => resolve(project.folder ?? ''))
      projects.push({
        sourceId: project.sourceId,
        repoId: repo.id,
        path,
        name: project.name,
        repoPath: repo.path
      })
    }
  }
  return { receipt, projects }
}

/**
 * Builds the daily Aero Orca profile from a stage: the stage is copied beside the target and renamed
 * into place, so a failure never leaves a half profile, and the stage is never touched.
 */
export async function applyAeroImport(given: AeroImportApplyOptions) {
  const stage = resolve(given.stage)
  const profile = resolve(given.profile)
  const options = { ...given, stage, profile }
  await assertStageUnopened(options, stage)
  const existed = await assertTargetFree(options, stage, profile)
  const { receipt, projects } = await readStage(stage)
  const language = mapAeroUiLanguage(
    await readText(join(stage, 'source-profile', 'ui-language.json'))
  )
  const autopilotText = await readText(join(stage, 'source-profile', 'autopilot.json'))
  const autonomy = planAeroAutonomySettings(
    autopilotText,
    await readText(join(stage, 'source-profile', 'quota-alerts.json'))
  )
  const grants: GrantPlan[] = mapAeroAutonomyGrants(autopilotText, projects, autonomy.approvalRepos)
  // A confidential workspace's store is read where it lives; the stage's registry names it.
  const stores = await planAeroDataStores(
    await readText(join(stage, 'source-profile', 'workspaces.json')),
    receipt.projects
  )
  const storePaths = new Map(stores.entries.map((entry) => [entry.id, entry.store]))
  const definitions = planAeroDefinitions(
    await Promise.all(
      stagedDefinitionSources(stage, receipt.projects, storePaths).map(readAeroRepoDefinitions)
    ),
    projects
  )
  // Personal MCP servers (roadmap 3.4): a stage made before this file was staged has none to import.
  const mcpSource = await readText(join(stage, 'source-profile', 'mcp-servers.json'))
  const mcp = planAeroMcpServers(mcpSource, projects)
  const report = {
    schema: 1,
    dryRun: options.dryRun,
    stage,
    stageCreatedAt: receipt.createdAt,
    profile,
    language,
    grants: grants.map((grant) => ({ ...grant })),
    autonomySettings: autonomy.report,
    automations: definitions.automations.map(({ name, sourceId, schedule }) => ({
      name,
      project: sourceId,
      schedule,
      enabled: false
    })),
    bots: definitions.bots.map(({ name, project }) => ({ name, project })),
    definitions: definitions.report,
    stores: stores.report,
    mcpServers: mcp.report,
    staysInAeroFortress: STAYS_IN_AEROFORTRESS,
    rollback: ['Close Aero Orca, then delete or rename the profile folder']
  }
  if (options.dryRun) {
    return report
  }
  const refused = stores.report.find((entry) => entry.status === 'refused')
  if (refused) {
    throw new Error(
      `The external store of workspace "${refused.project}" cannot be mapped: ${refused.reason}. Fix it (or remove the store from AeroFortress) and apply again; no profile was written`
    )
  }
  await mkdir(dirname(profile), { recursive: true })
  const temporary = await mkdtemp(join(dirname(profile), `${basename(profile)}.apply-`))
  try {
    await copyPath(stage, temporary, { recursive: true })
    // The staged copy of the servers file holds environment values; the profile keeps the names only.
    const stagedServers = join(temporary, 'source-profile', 'mcp-servers.json')
    const masked = maskAeroMcpEnv(await readText(stagedServers))
    await (masked === null
      ? rm(stagedServers, { force: true })
      : writeFile(stagedServers, masked, { mode: 0o600 }))
    if (language.applied) {
      const path = join(temporary, 'orca-data.json')
      const data = dataFile.parse(JSON.parse((await readText(path)) ?? '{}'))
      const settings = { ...data.settings, uiLanguage: language.applied }
      await writeFile(path, JSON.stringify({ ...data, settings }, null, 2), {
        mode: 0o600
      })
    }
    // The mapping is written into the new profile; the stores themselves are never touched.
    if (stores.entries.length > 0) {
      await replaceAeroDataStoreEntries(
        stores.entries.map(({ project, store }) => ({ project, store })),
        temporary
      )
    }
    for (const grant of grants) {
      if (grant.status === 'grant' && grant.repo && grant.level) {
        await mutateAeroAutonomyControl(temporary, grant.repo, {
          action: 'grant',
          level: grant.level,
          note: `Imported from AeroFortress autopilot.json (${grant.sourceId})`
        })
      }
    }
    await writeAeroAutonomySettings(temporary, autonomy)
    if (mcp.servers.length > 0) {
      await writeFile(
        join(temporary, MCP_PLAN_FILE),
        JSON.stringify(
          {
            schema: 1,
            plannedAt: new Date().toISOString(),
            servers: mcp.servers
          },
          null,
          2
        ),
        { flag: 'wx', mode: 0o600 }
      )
    }
    if (definitions.automations.length > 0 || definitions.bots.length > 0) {
      await writeFile(
        join(temporary, DEFINITIONS_PLAN_FILE),
        JSON.stringify(
          {
            schema: 1,
            plannedAt: new Date().toISOString(),
            automations: definitions.automations,
            bots: definitions.bots
          },
          null,
          2
        ),
        { flag: 'wx', mode: 0o600 }
      )
    }
    await writeFile(
      join(temporary, AERO_APPLY_RECEIPT),
      JSON.stringify({ ...report, appliedAt: new Date().toISOString() }, null, 2),
      { flag: 'wx', mode: 0o600 }
    )
    if (existed) {
      await rmdir(profile)
    }
    await rename(temporary, profile)
  } catch (error) {
    // Best effort: a locked file must not hide the failure that got us here.
    await rm(temporary, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100
    }).catch(() => undefined)
    throw error
  }
  return report
}
