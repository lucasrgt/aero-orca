import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useBotToolCredentialsRoot } from '../../bots/tools/bot-tool-credentials'
import {
  changeHostEntries,
  readMcpHostList,
  removeMcpServer
} from '../../mcp-servers/mcp-host-list'
import { mcpServersForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { applyAeroImport, AERO_APPLY_RECEIPT } from './aero-import-apply'
import { adoptAeroMcpServers } from './aero-import-mcp-adoption'
import { MCP_PLAN_FILE, MCP_RECEIPT_FILE } from './aero-import-mcp-plan-file'

const SECRET = 'sk-test-0123456789abcdef'
const roots: string[] = []
beforeEach(async () => {
  // Command servers never touch it; the pin only makes sure a mistake cannot reach the real home.
  const credentials = await mkdtemp(join(tmpdir(), 'aero-mcp-credentials-'))
  roots.push(credentials)
  useBotToolCredentialsRoot(credentials)
})
afterEach(async () => {
  useBotToolCredentialsRoot(null)
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

type McpRegistry = { servers: unknown[]; overrides: Record<string, Record<string, boolean>> }
async function stage(mcp: McpRegistry | null) {
  const root = await mkdtemp(join(tmpdir(), 'aero-apply-mcp-'))
  roots.push(root)
  const stageDir = join(root, 'aero-rehearsal-x')
  const projectPath = join(root, 'project')
  await mkdir(join(stageDir, 'source-profile'), { recursive: true })
  await mkdir(projectPath, { recursive: true })
  const write = (path: string, value: unknown) =>
    writeFile(join(stageDir, path), JSON.stringify(value))
  await write('aero-migration-receipt.json', {
    schema: 1,
    status: 'staged',
    createdAt: '2026-01-01T00:00:00.000Z',
    projects: [
      { id: 'aero-1', sourceId: 'proj', repoId: 'aero-1', folder: projectPath },
      { id: 'aero-2', sourceId: 'other', repoId: 'aero-2', folder: join(root, 'other') }
    ]
  })
  await write('orca-data.json', {
    schemaVersion: 1,
    repos: [
      { id: 'aero-1', path: projectPath },
      { id: 'aero-2', path: join(root, 'other') }
    ]
  })
  if (mcp !== null) {
    await write('source-profile/mcp-servers.json', mcp)
  }
  const profile = join(root, 'data', 'aero-orca')
  return {
    stageDir,
    profile,
    options: {
      stage: stageDir,
      profile,
      dryRun: false,
      refusedProfiles: [join(root, 'data', 'orca')],
      isProfileRunning: async () => false
    }
  }
}

const registry = {
  servers: [
    {
      name: 'brave',
      command: 'cmd',
      args: ['/c', 'npx', 'tool', '--token', SECRET],
      env: { API_KEY: SECRET },
      enabled: true
    },
    { name: 'windows', command: 'uvx', args: ['tool'], env: {}, enabled: false }
  ],
  overrides: { other: { brave: false } }
}

// The host's list folder, as mcpHostListFolder() names it under the profile's user data.
const hostFolder = (profile: string) => join(profile, 'mcp-servers')
const listFile = (profile: string) => join(hostFolder(profile), '.orca', 'bot-tools.json')
const launchNames = (profile: string, agent: string, key: string | null) =>
  mcpServersForLaunch(agent, { key }, hostFolder(profile)).then(({ servers }) =>
    servers.map((server) => server.name)
  )

it('leaves a plan in the profile and keeps the values out of the receipt', async () => {
  const { profile, options, stageDir } = await stage(registry)
  const report = await applyAeroImport(options)
  const plan = await readFile(join(profile, MCP_PLAN_FILE), 'utf8')
  // The plan is what the app writes into the list, values included; the receipt is names and counts.
  expect(plan).toContain(SECRET)
  const receipt = await readFile(join(profile, AERO_APPLY_RECEIPT), 'utf8')
  expect(receipt).not.toContain(SECRET)
  expect(JSON.stringify(report)).not.toContain(SECRET)
  expect(report.mcpServers.servers[0]).toMatchObject({
    name: 'brave',
    status: 'import',
    envKeys: ['API_KEY'],
    argCount: 5,
    workspaces: 'all workspaces except other'
  })
  // The command line never writes the list itself.
  await expect(readFile(listFile(profile))).rejects.toThrow()
  // The profile's copy of the servers file keeps the environment names, not the values.
  const copy = JSON.parse(
    await readFile(join(profile, 'source-profile', 'mcp-servers.json'), 'utf8')
  )
  expect(copy.servers[0].env).toEqual({ API_KEY: '(not copied)' })
  expect(copy.servers[1].name).toBe('windows')
  // The stage the owner made is left as it was.
  expect(await readFile(join(stageDir, 'source-profile', 'mcp-servers.json'), 'utf8')).toContain(
    SECRET
  )
})

it('puts the servers into the list on the first open, with the switches kept', async () => {
  const { profile, options } = await stage(registry)
  await applyAeroImport(options)
  const folder = hostFolder(profile)
  await adoptAeroMcpServers(profile, folder)
  const list = await readMcpHostList(folder)
  expect(list.servers.map((server) => [server.name, server.transport])).toEqual([
    ['brave', 'command'],
    ['windows', 'command']
  ])
  // brave is on in the imported project and off where the source override said off; windows is off.
  expect(await launchNames(profile, 'claude', 'aero-1')).toEqual(['brave'])
  expect(await launchNames(profile, 'claude', 'aero-2')).toEqual([])
  expect(await launchNames(profile, 'claude', 'aero-new')).toEqual(['brave'])
  expect(await launchNames(profile, 'codex', 'aero-1')).toEqual(['brave'])
  // The values live in the list (owner-only), never in the receipt, and the plan is gone.
  expect(await readFile(listFile(profile), 'utf8')).toContain(SECRET)
  const receipt = await readFile(join(profile, MCP_RECEIPT_FILE), 'utf8')
  expect(receipt).not.toContain(SECRET)
  expect(JSON.parse(receipt)).toMatchObject({
    status: 'complete',
    results: [
      { name: 'brave', status: 'added' },
      { name: 'windows', status: 'added' }
    ]
  })
  await expect(readFile(join(profile, MCP_PLAN_FILE))).rejects.toThrow()
})

it('tells the app the list changed, and removes a plan left after an adoption', async () => {
  const { profile, options } = await stage(registry)
  await applyAeroImport(options)
  const folder = hostFolder(profile)
  let changed = 0
  await adoptAeroMcpServers(profile, folder, () => (changed += 1))
  expect(changed).toBe(1)
  // A plan that comes back after a complete adoption is dropped, never adopted again.
  await writeFile(join(profile, MCP_PLAN_FILE), 'leftover')
  await adoptAeroMcpServers(profile, folder, () => (changed += 1))
  expect(changed).toBe(1)
  await expect(readFile(join(profile, MCP_PLAN_FILE))).rejects.toThrow()
})

it('adopts once: a server the owner removed afterwards is not brought back', async () => {
  const { profile, options } = await stage(registry)
  await applyAeroImport(options)
  const folder = hostFolder(profile)
  await adoptAeroMcpServers(profile, folder)
  const { servers } = await readMcpHostList(folder)
  await removeMcpServer(servers[0]!.id, folder)
  await adoptAeroMcpServers(profile, folder)
  expect((await readMcpHostList(folder)).servers.map((server) => server.name)).toEqual(['windows'])
})

it('leaves a server of the same name that the list already has', async () => {
  const { profile, options } = await stage(registry)
  await applyAeroImport(options)
  const folder = hostFolder(profile)
  await changeHostEntries(folder, () => [
    {
      server: { name: 'brave', command: 'mine', args: [] },
      extras: { id: 'existing-id-1' },
      id: 'existing-id-1'
    }
  ])
  await adoptAeroMcpServers(profile, folder)
  const { servers } = await readMcpHostList(folder)
  expect(servers.map((server) => [server.name, server.detail])).toEqual([
    ['brave', 'mine'],
    ['windows', expect.any(String)]
  ])
  const receipt = JSON.parse(await readFile(join(profile, MCP_RECEIPT_FILE), 'utf8'))
  expect(receipt.results[0]).toMatchObject({ name: 'brave', status: 'already-there' })
})

it('retries a failed write on the next opens, three attempts in all', async () => {
  const { profile, options } = await stage(registry)
  await applyAeroImport(options)
  // A file where the list's folder must go makes every write fail.
  const folder = hostFolder(profile)
  await writeFile(folder, 'in the way')
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await adoptAeroMcpServers(profile, folder)
    const receipt = JSON.parse(await readFile(join(profile, MCP_RECEIPT_FILE), 'utf8'))
    expect(receipt).toMatchObject({ status: 'incomplete', attempts: Math.min(attempt, 3) })
    expect(JSON.stringify(receipt)).not.toContain(SECRET)
  }
  // The plan stays for the owner; nothing more tries.
  expect((await readFile(join(profile, MCP_PLAN_FILE), 'utf8')).length).toBeGreaterThan(0)
})

it('plans the same on a dry run and writes nothing', async () => {
  const { profile, options } = await stage(registry)
  const report = await applyAeroImport({ ...options, dryRun: true })
  expect(report.mcpServers.servers.map((server) => server.name)).toEqual(['brave', 'windows'])
  await expect(readFile(join(profile, AERO_APPLY_RECEIPT))).rejects.toThrow()
})

it('plans no list when the stage has no servers file', async () => {
  const { profile, options } = await stage(null)
  const report = await applyAeroImport(options)
  expect(report.mcpServers.issues[0]).toContain('no mcp-servers.json')
  await expect(readFile(join(profile, MCP_PLAN_FILE))).rejects.toThrow()
  await adoptAeroMcpServers(profile, hostFolder(profile))
  await expect(readFile(join(profile, MCP_RECEIPT_FILE))).rejects.toThrow()
})
