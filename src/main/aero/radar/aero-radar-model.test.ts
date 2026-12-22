import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { aeroRadarClaudeArgs, runAeroRadarClaude } from './aero-radar-model'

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

const input = (signal: AbortSignal) => ({
  prompt: 'find <work>\nnow',
  task: 'research' as const,
  model: 'sonnet',
  minutes: 1,
  env: { ...process.env },
  signal
})

it('runs the CLI caged, in an empty folder that goes away with every process it left', async () => {
  const { answer, costUsd } = await runAeroRadarClaude(input(new AbortController().signal), program)
  expect(answer).toMatchObject({
    args: aeroRadarClaudeArgs(
      'research',
      'sonnet',
      join(String(answer.cwd), '..', 'settings.json')
    ),
    denied: expect.arrayContaining(['WebFetch(domain:*.1)', 'WebFetch(domain:localhost)']),
    mentionsOff: '1',
    prompt: 'find <work>\nnow',
    files: []
  })
  expect(costUsd).toBe(0.25)
  expect(existsSync(join(String(answer.cwd), '..'))).toBe(false)
  expect(() => process.kill(Number(answer.orphan), 0)).toThrow()
})

it('starts nothing once it was stopped', async () => {
  await expect(
    runAeroRadarClaude(input(AbortSignal.abort(new Error('stopped'))), program)
  ).rejects.toThrow('stopped')
})

it('gives research the web only, the board nothing, and neither a session or MCP server', () => {
  const after = (args: string[], flag: string, count = 1) => {
    const at = args.indexOf(flag) + 1
    return at === 0 ? null : args.slice(at, at + count)
  }
  const research = aeroRadarClaudeArgs('research', 'sonnet', 'settings.json')
  const board = aeroRadarClaudeArgs('board', 'sonnet', 'settings.json')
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
    expect(args.filter((arg) => /mcp-config$|permission/.test(arg))).toEqual([
      '--strict-mcp-config'
    ])
  }
  expect(board.slice(board.indexOf('--disallowedTools'))).toEqual(
    expect.arrayContaining(['WebSearch', 'WebFetch'])
  )
})
