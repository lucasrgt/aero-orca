import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { linkClaudeDesktop, readClaudeDesktopLink } from '../aero-claude-desktop-link'
import { settleMirrors } from './aero-cli-mirror'

let root: string
let mirrors: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-cli-mirror-'))
  mirrors = join(root, 'mirrors')
  await mkdir(join(root, 'desktop'))
  for (const name of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc']) {
    await mkdir(join(mirrors, name), { recursive: true })
    await writeFile(join(mirrors, name, 'orca.exe'), '')
    await utimes(join(mirrors, name), new Date(0), new Date(0))
  }
})

afterEach(() => rm(root, { recursive: true, force: true }))

const host = (mirror: string) => ({
  configDirs: [join(root, 'desktop')],
  launcher: join(mirrors, mirror, 'orca.exe'),
  userDataPath: join(root, 'profile'),
  platform: 'win32' as const
})

it('moves the Claude Desktop link on before removing a mirror, and keeps the one it started with', async () => {
  await linkClaudeDesktop(host('aaaaaaaaaaaa'), 'C:\\work\\project')

  await settleMirrors(mirrors, 'cccccccccccc', host('cccccccccccc'))
  expect((await readClaudeDesktopLink(host('cccccccccccc'))).current).toBe(true)
  expect((await readdir(mirrors)).sort()).toEqual(['aaaaaaaaaaaa', 'cccccccccccc'])

  await settleMirrors(mirrors, 'cccccccccccc', host('cccccccccccc'))
  expect(await readdir(mirrors)).toEqual(['cccccccccccc'])
})

it('keeps a mirror named by a config that is not valid JSON', async () => {
  const broken = '{ "mcpServers": { "aero-orca": { "command": "x/aaaaaaaaaaaa/orca.exe" }'
  await writeFile(join(root, 'desktop', 'claude_desktop_config.json'), broken)
  await settleMirrors(mirrors, 'cccccccccccc', host('cccccccccccc'))
  expect((await readdir(mirrors)).sort()).toEqual(['aaaaaaaaaaaa', 'cccccccccccc'])
})
