import { basename } from 'node:path'
import { z } from 'zod'
import { BotToolServerSchema, type BotToolServer } from '../../../shared/bot-tools'
import type { McpServerWorkspaces } from '../../../shared/mcp-servers/mcp-servers'
import type { ImportedProject } from './aero-import-apply-mapping'

/** One server Orca's host list gets, with where it is on. */
export type McpServerPlan = {
  server: BotToolServer
  workspaces: McpServerWorkspaces
}

/**
 * What the receipt says about a server. It never carries an argument or an environment value (either
 * may hold a token): only the executable's file name, how many arguments, and the environment names.
 */
export type McpServerOutcome = {
  name: string
  status: 'import' | 'skipped'
  reason?: string
  /** The source's own switch; a disabled server is imported and left on in no workspace. */
  enabled?: boolean
  command?: string
  argCount?: number
  envKeys?: string[]
  /** Where it is on, in words; project names are the source workspace ids. */
  workspaces?: string
  notes?: string[]
}
export type McpOverrideOutcome = {
  workspace: string
  server: string
  /** `on` or `off`, as the source said. */
  value: 'on' | 'off'
  status: 'applied' | 'skipped'
  reason?: string
}
export type McpImportReport = {
  servers: McpServerOutcome[]
  overrides: McpOverrideOutcome[]
  issues: string[]
}
export type McpImportPlan = { servers: McpServerPlan[]; report: McpImportReport }

const registry = z.looseObject({
  servers: z.array(z.unknown()).optional(),
  overrides: z.record(z.string(), z.unknown()).optional()
})
// The name Aero Orca injects its own server under (AERO_KNOWLEDGE_SERVER_NAME in aero-injection-plugin.ts, which
// is not imported here: it would pull the app's launch code into the command line's type graph).
const AERO_KNOWLEDGE_SERVER_NAME = 'knowledge'
const withEnv = z.looseObject({ env: z.record(z.string(), z.unknown()) })
const nameOnly = z.looseObject({ name: z.string() })
const source = z.looseObject({
  name: z.string(),
  command: z.string(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional()
})

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The part of an executable path a receipt may show: its file name. */
const executableName = (command: string): string =>
  basename(command.replaceAll('\\', '/')).slice(0, 64)

/** Where a server is on, in words, from the project lists (`on`/`off` hold source workspace ids). */
function describeWorkspaces(later: boolean, named: readonly string[]): string {
  if (later) {
    return named.length === 0 ? 'all workspaces' : `all workspaces except ${named.join(', ')}`
  }
  return named.length === 0 ? 'no workspace (off)' : `only ${named.join(', ')}`
}

const URL_SERVER_FIELDS = new Set(['url', 'transport', 'headers', 'credential'])

/** Which fields of a command server the schema refused: names only, never a value. */
function rejectedFields(error: z.ZodError): string {
  const issues = error.issues.flatMap((issue) =>
    issue.code === 'invalid_union' ? issue.errors.flat() : [issue]
  )
  const fields = issues.map((issue) => String(issue.path[0] ?? 'name'))
  return [...new Set(fields.filter((field) => !URL_SERVER_FIELDS.has(field)))].join(', ') || 'name'
}

type Overrides = ReadonlyMap<string, ReadonlyMap<string, unknown>>

function overridesOf(raw: Record<string, unknown> | undefined): Overrides {
  return new Map(
    Object.entries(raw ?? {}).flatMap(([workspace, entries]) =>
      entries !== null && typeof entries === 'object' && !Array.isArray(entries)
        ? [[workspace, new Map(Object.entries(entries))] as const]
        : []
    )
  )
}

/**
 * The workspaces a server is on in. Aero decides per workspace: its override, else the server's own
 * switch. Orca decides per project (repo id), so a project several Aero workspaces share is on only when
 * all of them agree (an import never turns a server on where an Aero workspace had it off).
 */
function workspacesFor(
  name: string,
  enabled: boolean,
  overrides: Overrides,
  projects: readonly ImportedProject[]
): {
  workspaces: McpServerWorkspaces
  named: string[]
  notes: string[]
  /** Source workspaces of projects whose workspaces disagree, so the project is off. */
  disagreeing: string[]
} {
  const byRepo = new Map<string, ImportedProject[]>()
  for (const project of projects) {
    byRepo.set(project.repoId, [...(byRepo.get(project.repoId) ?? []), project])
  }
  const deviating: { repoId: string; label: string }[] = []
  const notes: string[] = []
  const disagreeing: string[] = []
  for (const [repoId, members] of byRepo) {
    const wanted = members.map((member) => {
      const value = overrides.get(member.sourceId)?.get(name)
      return typeof value === 'boolean' ? value : enabled
    })
    const agreed = wanted.every((value) => value === wanted[0])
    const effective = agreed ? wanted[0]! : false
    if (!agreed) {
      disagreeing.push(...members.map((member) => member.sourceId))
      notes.push(
        `Workspaces ${members.map((member) => member.sourceId).join(', ')} share one Orca project and disagree: off there`
      )
    }
    if (effective !== enabled) {
      deviating.push({ repoId, label: members.map((member) => member.sourceId).join('+') })
    }
  }
  const keys = deviating.map(({ repoId }) => repoId).sort()
  const named = deviating.map(({ label }) => label).sort()
  return {
    workspaces: { later: enabled, on: enabled ? [] : keys, off: enabled ? keys : [] },
    named,
    notes,
    disagreeing
  }
}

/**
 * Plans the personal MCP servers (`mcp-servers.json`, roadmap 3.4) for Orca's host list. A command
 * server keeps its command, arguments and environment. A disabled server is imported and on in no
 * workspace; `overrides` (workspace to server to on/off) become the per-project choice where the
 * workspace is an imported project. Anything else is skipped with the reason.
 */
export function planAeroMcpServers(
  sourceText: string | null,
  projects: readonly ImportedProject[]
): McpImportPlan {
  if (sourceText === null) {
    return {
      servers: [],
      report: {
        servers: [],
        overrides: [],
        issues: [
          'The stage has no mcp-servers.json (the source had none, or the stage predates MCP import)'
        ]
      }
    }
  }
  const parsed = registry.safeParse(parseJson(sourceText))
  if (!parsed.success) {
    return {
      servers: [],
      report: { servers: [], overrides: [], issues: ['mcp-servers.json is not readable'] }
    }
  }
  const overrides = overridesOf(parsed.data.overrides)
  const servers: McpServerPlan[] = []
  const outcomes: McpServerOutcome[] = []
  const taken = new Set<string>()
  const disagreed = new Map<string, ReadonlySet<string>>()
  const skip = (name: string, reason: string) => outcomes.push({ name, status: 'skipped', reason })
  for (const raw of parsed.data.servers ?? []) {
    const entry = source.safeParse(raw)
    if (!entry.success) {
      const named = nameOnly.safeParse(raw)
      skip(
        named.success ? named.data.name : '(unnamed)',
        'Not a command server (needs a name and a command)'
      )
      continue
    }
    const { name, command, args = [], env, enabled = true } = entry.data
    if (name === AERO_KNOWLEDGE_SERVER_NAME) {
      skip(name, 'Aero Orca provides its own knowledge server')
    } else if (taken.has(name)) {
      skip(name, 'Another server has the same name')
    } else {
      const server = BotToolServerSchema.safeParse({
        name,
        command,
        args,
        ...(env && Object.keys(env).length > 0 ? { env } : {})
      })
      if (!server.success) {
        skip(name, `Orca does not accept this definition (${rejectedFields(server.error)})`)
      } else {
        taken.add(name)
        const { workspaces, named, notes, disagreeing } = workspacesFor(
          name,
          enabled,
          overrides,
          projects
        )
        disagreed.set(name, new Set(disagreeing))
        servers.push({ server: server.data, workspaces })
        outcomes.push({
          name,
          status: 'import',
          enabled,
          command: executableName(command),
          argCount: args.length,
          envKeys: Object.keys(env ?? {}).sort(),
          workspaces: describeWorkspaces(workspaces.later, named),
          ...(notes.length > 0 ? { notes } : {})
        })
      }
    }
  }
  const imported = new Set(servers.map(({ server }) => server.name))
  const known = new Set(projects.map((project) => project.sourceId))
  const overrideOutcomes: McpOverrideOutcome[] = []
  for (const [workspace, entries] of overrides) {
    for (const [server, value] of entries) {
      if (typeof value !== 'boolean') {
        continue
      }
      const reason = !known.has(workspace)
        ? 'Not an imported project'
        : !imported.has(server)
          ? 'No imported server has this name'
          : value && disagreed.get(server)?.has(workspace)
            ? 'Shares an Orca project with workspaces that disagree, so it stays off there'
            : undefined
      overrideOutcomes.push({
        workspace,
        server,
        value: value ? 'on' : 'off',
        status: reason ? 'skipped' : 'applied',
        ...(reason ? { reason } : {})
      })
    }
  }
  return { servers, report: { servers: outcomes, overrides: overrideOutcomes, issues: [] } }
}

/**
 * The servers file as the profile keeps it: every environment value replaced, names kept. Null when it
 * is not readable as a servers file, so the caller drops it rather than keep unknown content.
 */
export function maskAeroMcpEnv(sourceText: string | null): string | null {
  const parsed = registry.safeParse(sourceText === null ? null : parseJson(sourceText))
  if (!parsed.success) {
    return null
  }
  const servers = (parsed.data.servers ?? []).map((raw) => {
    const entry = withEnv.safeParse(raw)
    return entry.success
      ? {
          ...entry.data,
          env: Object.fromEntries(Object.keys(entry.data.env).map((key) => [key, '(not copied)']))
        }
      : raw
  })
  return JSON.stringify({ ...parsed.data, servers }, null, 2)
}
