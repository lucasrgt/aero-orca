import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readAeroSpendSnapshot } from '../autonomy/aero-spend-ledger'
import { askAeroSuggestions } from './aero-suggest-model'

// Stands in for the CLI: answers with how it was launched.
const FAKE_CLI = `
const { readFileSync, readdirSync } = require('node:fs')
console.log(JSON.stringify({
  is_error: false,
  total_cost_usd: 0.02,
  structured_output: {
    args: process.argv.slice(2),
    prompt: readFileSync(0, 'utf8'),
    cwd: process.cwd(),
    files: readdirSync('.'),
    mentions: process.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS,
    token: process.env.GH_TOKEN
  }
}))
`

// It starts a real process, which is slow to begin on a busy Windows machine.
test('the paid call has no tools, no mentioned files, no GitHub login and no project folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-suggest-cli-'))
  try {
    const script = join(root, 'cli.cjs'),
      windows = process.platform === 'win32',
      program = join(root, windows ? 'claude.cmd' : 'claude')
    await writeFile(script, FAKE_CLI)
    await writeFile(
      program,
      windows
        ? `@"${process.execPath}" "${script}" %*\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
      { mode: 0o755 }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake CLI above answers this shape.
    const answer = (await askAeroSuggestions(
      {
        dataDirectory: root,
        key: 'project',
        prompt: 'signals\nhere',
        env: { ...process.env, GH_TOKEN: 'owner-token' },
        signal: new AbortController().signal
      },
      program
    )) as { args: string[]; cwd: string }
    expect(answer).toMatchObject({
      prompt: 'signals\nhere',
      files: [],
      mentions: '1',
      token: 'none'
    })
    expect(answer.args[answer.args.indexOf('--tools') + 1]).toBe('')
    expect(answer.args[answer.args.indexOf('--setting-sources') + 1]).toBe('')
    expect(answer.args).toContain('--strict-mcp-config')
    expect(answer.args.slice(answer.args.indexOf('--disallowedTools'))).toEqual(
      expect.arrayContaining(['Read', 'Read(//**)', 'Bash', 'WebFetch'])
    )
    expect(answer.args[answer.args.indexOf('--max-budget-usd') + 1]).toBe('0.5')
    expect(existsSync(answer.cwd)).toBe(false)
    expect((await readAeroSpendSnapshot(root)).today).toMatchObject({ recorded: 0.02, heldRuns: 0 })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 45_000)
