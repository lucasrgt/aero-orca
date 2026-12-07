import { expect, it } from 'vitest'
import { AERO_KNOWLEDGE_SERVER_NAME } from '../aero-injection-plugin'
import { planAeroMcpServers } from './aero-import-mcp-mapping'

// `mono` and `web` are two source workspaces of one Orca project (r1).
const projects = [
  { sourceId: 'mono', repoId: 'r1', path: 'C:/src/mono' },
  { sourceId: 'web', repoId: 'r1', path: 'C:/src/mono/apps/web' },
  { sourceId: 'solo', repoId: 'r2', path: 'C:/src/solo' }
]
const file = (servers: unknown[], overrides: unknown = {}) => JSON.stringify({ servers, overrides })
const browser = {
  name: 'browser',
  command: 'cmd',
  args: ['/c', 'npx', 'tool', '--userDataDir', 'C:/profile'],
  env: {},
  enabled: true
}
const desktop = { name: 'desktop', command: 'uvx', args: ['tool'], env: {}, enabled: false }

it('imports an enabled server on everywhere and a disabled one present but on nowhere', () => {
  const plan = planAeroMcpServers(file([browser, desktop]), projects)
  expect(plan.servers.map(({ server, workspaces }) => [server.name, workspaces])).toEqual([
    ['browser', { later: true, on: [], off: [] }],
    ['desktop', { later: false, on: [], off: [] }]
  ])
  expect(plan.servers[0]?.server).toEqual({
    name: 'browser',
    command: 'cmd',
    args: browser.args
  })
  expect(plan.report.servers.map((entry) => [entry.name, entry.status, entry.workspaces])).toEqual([
    ['browser', 'import', 'all workspaces'],
    ['desktop', 'import', 'no workspace (off)']
  ])
})

it('turns per-workspace overrides into the project choice, whichever way the server defaults', () => {
  const plan = planAeroMcpServers(
    file([browser, desktop], { solo: { browser: false, desktop: true } }),
    projects
  )
  expect(plan.servers[0]?.workspaces).toEqual({ later: true, on: [], off: ['r2'] })
  expect(plan.servers[1]?.workspaces).toEqual({ later: false, on: ['r2'], off: [] })
  expect(plan.report.servers[0]?.workspaces).toBe('all workspaces except solo')
  expect(plan.report.servers[1]?.workspaces).toBe('only solo')
  expect(
    plan.report.overrides.map((entry) => [entry.workspace, entry.server, entry.status])
  ).toEqual([
    ['solo', 'browser', 'applied'],
    ['solo', 'desktop', 'applied']
  ])
})

it('keeps a server off in a project whose source workspaces disagree', () => {
  const plan = planAeroMcpServers(file([browser], { web: { browser: false } }), projects)
  expect(plan.servers[0]?.workspaces).toEqual({ later: true, on: [], off: ['r1'] })
  expect(plan.report.servers[0]?.notes?.join(' ')).toContain('mono, web share one Orca project')
  const turnedOn = planAeroMcpServers(file([desktop], { web: { desktop: true } }), projects)
  expect(turnedOn.servers[0]?.workspaces).toEqual({ later: false, on: [], off: [] })
  // The dropped "on" is reported as skipped, not applied; an "off" that took effect is applied.
  expect(turnedOn.report.overrides).toEqual([
    {
      workspace: 'web',
      server: 'desktop',
      value: 'on',
      status: 'skipped',
      reason: 'Shares an Orca project with workspaces that disagree, so it stays off there'
    }
  ])
  expect(plan.report.overrides[0]).toMatchObject({ value: 'off', status: 'applied' })
  const both = planAeroMcpServers(
    file([desktop], { web: { desktop: true }, mono: { desktop: true } }),
    projects
  )
  expect(both.servers[0]?.workspaces).toEqual({ later: false, on: ['r1'], off: [] })
  expect(both.report.overrides.map((entry) => entry.status)).toEqual(['applied', 'applied'])
})

it('skips what Orca cannot take, with a reason, and reports unknown workspaces and servers', () => {
  const plan = planAeroMcpServers(
    file(
      [
        browser,
        { ...browser, args: ['again'] },
        { name: AERO_KNOWLEDGE_SERVER_NAME, command: 'x' },
        { name: '-bad', command: 'x' },
        { name: 'empty', command: '' },
        { name: 'nocommand' },
        'text'
      ],
      { ghost: { browser: false }, solo: { missing: true, browser: 'maybe' } }
    ),
    projects
  )
  const reasons = Object.fromEntries(plan.report.servers.map((entry) => [entry.name, entry.reason]))
  expect(plan.servers.map(({ server }) => server.name)).toEqual(['browser'])
  expect(reasons.browser).toBe('Another server has the same name')
  expect(reasons[AERO_KNOWLEDGE_SERVER_NAME]).toContain('knowledge server')
  expect(reasons['-bad']).toContain('name')
  expect(reasons.empty).toContain('command')
  expect(reasons.nocommand).toContain('needs a name and a command')
  expect(reasons['(unnamed)']).toContain('needs a name and a command')
  expect(plan.report.overrides).toEqual([
    {
      workspace: 'ghost',
      server: 'browser',
      value: 'off',
      status: 'skipped',
      reason: 'Not an imported project'
    },
    {
      workspace: 'solo',
      server: 'missing',
      value: 'on',
      status: 'skipped',
      reason: 'No imported server has this name'
    }
  ])
})

it('never puts an argument or an environment value in the report, only names and counts', () => {
  const secret = 'sk-live-0123456789'
  const plan = planAeroMcpServers(
    file([
      {
        ...browser,
        command: 'C:\\tools\\runner.exe',
        args: ['--token', secret],
        env: { API_KEY: secret }
      }
    ]),
    projects
  )
  // The server keeps its values for the host list; the receipt side never sees them.
  expect(JSON.stringify(plan.servers)).toContain(secret)
  expect(JSON.stringify(plan.report)).not.toContain(secret)
  expect(plan.report.servers[0]).toMatchObject({
    command: 'runner.exe',
    argCount: 2,
    envKeys: ['API_KEY']
  })
})

it('tolerates a missing or broken file', () => {
  expect(planAeroMcpServers(null, projects).report.issues[0]).toContain('no mcp-servers.json')
  expect(planAeroMcpServers('{', projects)).toMatchObject({
    servers: [],
    report: { issues: ['mcp-servers.json is not readable'] }
  })
  expect(planAeroMcpServers('{}', projects)).toEqual({
    servers: [],
    report: { servers: [], overrides: [], issues: [] }
  })
})
