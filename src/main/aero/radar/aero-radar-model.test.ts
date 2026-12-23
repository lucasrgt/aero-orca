import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { aeroRadarClaudeArgs, aeroRadarPilotEnv, runAeroRadarClaude } from './aero-radar-model'

// Stands in for the CLI: answers with how it was launched and leaves a child behind.
const FAKE_CLI = `
const { spawn } = require('node:child_process')
const { readFileSync, readdirSync } = require('node:fs')
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
child.unref()
console.log(JSON.stringify({
  total_cost_usd: 0.25,
  structured_output: {
    args: process.argv.slice(2),
    prompt: readFileSync(0, 'utf8'),
    cwd: process.cwd(),
    files: readdirSync('.'),
    denied: JSON.parse(readFileSync(process.argv[process.argv.indexOf('--settings') + 1], 'utf8'))
      .permissions.deny,
    mentionsOff: process.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS,
    orphan: child.pid
  }
}))
`

let root: string
let program: string
beforeEach(async () => {
  spent = { started: false }
  root = await mkdtemp(join(tmpdir(), 'aero-radar-cli-'))
  const script = join(root, 'cli.cjs')
  await writeFile(script, FAKE_CLI)
  const windows = process.platform === 'win32'
  program = join(root, windows ? 'claude.cmd' : 'claude')
  await writeFile(
    program,
    windows
      ? `@"${process.execPath}" "${script}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
    { mode: 0o755 }
  )
})
afterEach(() => rm(root, { recursive: true, force: true }))

let spent: { started: boolean; usd?: number }
const spend = {
  maxUsd: 1.5,
  started: () => {
    spent.started = true
  },
  report: ({ usd }: { usd?: number }) => {
    spent.usd = usd
  }
}
const input = (signal: AbortSignal) => ({
  prompt: 'find <work>\nnow',
  task: 'research' as const,
  model: 'sonnet',
  minutes: 1,
  env: { ...process.env },
  signal
})

it('runs the CLI caged, in an empty folder that goes away with every process it left', async () => {
  const { answer, costUsd } = await runAeroRadarClaude(
    input(new AbortController().signal),
    spend,
    program
  )
  expect(answer).toMatchObject({
    args: aeroRadarClaudeArgs(
      'research',
      'sonnet',
      join(String(answer.cwd), '..', 'settings.json'),
      1.5
    ),
    denied: expect.arrayContaining([
      'WebFetch(domain:*.1)',
      'WebFetch(domain:localhost)',
      'WebFetch(domain:localtest.me)',
      'WebFetch(domain:*.nip.io)'
    ]),
    mentionsOff: '1',
    prompt: 'find <work>\nnow',
    files: []
  })
  expect(costUsd).toBe(0.25)
  expect(spent).toEqual({ started: true, usd: 0.25 })
  expect(existsSync(join(String(answer.cwd), '..'))).toBe(false)
  expect(() => process.kill(Number(answer.orphan), 0)).toThrow()
})

it('starts nothing once it was stopped', async () => {
  await expect(
    runAeroRadarClaude(input(AbortSignal.abort(new Error('stopped'))), spend, program)
  ).rejects.toThrow('stopped')
  expect(spent.started).toBe(false)
})

it('gives research the web only, the board nothing, and neither a session or MCP server', () => {
  const after = (args: string[], flag: string, count = 1) => {
    const at = args.indexOf(flag) + 1
    return at === 0 ? null : args.slice(at, at + count)
  }
  const research = aeroRadarClaudeArgs('research', 'sonnet', 'settings.json', 1.5)
  const board = aeroRadarClaudeArgs('board', 'sonnet', 'settings.json', 1.5)
  expect(after(research, '--tools')).toEqual(['WebSearch,WebFetch'])
  expect(after(research, '--allowedTools', 3)).toEqual([
    'WebSearch',
    'WebFetch',
    '--disallowedTools'
  ])
  expect(after(board, '--tools')).toEqual([''])
  expect(after(board, '--allowedTools')).toBeNull()
  for (const args of [research, board]) {
    expect(args).toEqual(
      expect.arrayContaining([
        '--no-session-persistence',
        '--strict-mcp-config',
        'Bash',
        'Read(//**)'
      ])
    )
    expect(after(args, '--setting-sources')).toEqual([''])
    expect(after(args, '--max-budget-usd')).toEqual(['1.50'])
    expect(args.filter((arg) => /mcp-config$|permission/.test(arg))).toEqual([
      '--strict-mcp-config'
    ])
  }
  expect(board.slice(board.indexOf('--disallowedTools'))).toEqual(
    expect.arrayContaining(['WebSearch', 'WebFetch'])
  )
})

it('lets a pilot write files in its folder and run nothing', () => {
  const args = aeroRadarClaudeArgs('pilot', 'sonnet', 'settings.json', 10)
  const after = (flag: string) => args[args.indexOf(flag) + 1]
  const denied = args.slice(args.indexOf('--disallowedTools') + 1)
  expect(args).toEqual(
    expect.arrayContaining(['--restricted', '--safe-mode', '--strict-mcp-config'])
  )
  expect(after('--permission-mode')).toBe('acceptEdits')
  expect(after('--tools')).toBe('Read,Write,Edit,Glob,Grep,WebSearch,WebFetch')
  expect(args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--disallowedTools'))).toEqual(
    ['WebSearch', 'WebFetch']
  )
  expect(denied).toEqual([
    'Bash',
    'PowerShell',
    'NotebookEdit',
    'Task',
    'Agent',
    'Workflow',
    'Skill'
  ])
  expect(args).not.toContain('--add-dir')
})

it('leaves every secret but the Claude login out of a pilot', () => {
  const kept = ['Path', 'SystemRoot', 'HOME', 'https_proxy', 'CLAUDE_CONFIG_DIR']
  const left = ['GH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'MY_PATH', 'NODE_OPTIONS']
  const env = Object.fromEntries([...kept, ...left].map((name) => [name, name]))
  expect(Object.keys(aeroRadarPilotEnv(env))).toEqual(kept)
})
