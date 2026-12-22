import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withProjects } from './aero-claude-desktop-project'
import {
  claudeDesktopConfigDirs,
  linkClaudeDesktop,
  readClaudeDesktopLink,
  refreshClaudeDesktopLink,
  unlinkClaudeDesktop,
  type ClaudeDesktopLinkHost
} from './aero-claude-desktop-link'

const FILE = 'claude_desktop_config.json'
const USER_CONFIG = `{
    "globalShortcut": "Ctrl+Space",
    "mcpServers": {
        "other": { "command": "npx", "args": ["x"], "env": { "TOKEN": "keep-me" } }
    },
    "futureKey": { "nested": [1, 2, 3], "big": 1.50 }
}
`

let root: string
let host: ClaudeDesktopLinkHost
const dir = (name: string) => join(root, name)
const file = (name: string) => join(root, name, FILE)
const read = (name: string) => readFile(file(name), 'utf8')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-claude-desktop-'))
  await mkdir(dir('classic'))
  await mkdir(dir('store'))
  const launcher = join(root, 'orca-launcher')
  await writeFile(launcher, '')
  host = {
    configDirs: [dir('classic'), dir('store'), dir('missing')],
    launcher,
    userDataPath: dir('profile'),
    platform: 'linux'
  }
})

afterEach(() => rm(root, { recursive: true, force: true }))

describe('the Claude Desktop link', () => {
  it('adds only its own entry, keeps a backup, and unlinks back to the same bytes', async () => {
    await writeFile(file('classic'), USER_CONFIG)

    const linked = await linkClaudeDesktop(host, '/work/my project')

    expect(linked).toEqual({
      state: { installed: true, linked: true, projectPath: '/work/my project', current: true }
    })
    const entry = {
      command: host.launcher,
      args: ['aero', 'mcp', '--path', '/work/my project'],
      env: { ORCA_USER_DATA_PATH: dir('profile') }
    }
    expect(JSON.parse(await read('classic'))).toEqual({
      globalShortcut: 'Ctrl+Space',
      mcpServers: {
        other: { command: 'npx', args: ['x'], env: { TOKEN: 'keep-me' } },
        'aero-orca': entry
      },
      futureKey: { nested: [1, 2, 3], big: 1.5 }
    })
    expect(await readFile(`${file('classic')}.bak`, 'utf8')).toBe(USER_CONFIG)
    expect(JSON.parse(await read('store'))).toEqual({ mcpServers: { 'aero-orca': entry } })
    expect(await readdir(root)).not.toContain('missing')

    await linkClaudeDesktop(host, '/work/second')
    expect(Object.keys(JSON.parse(await read('classic')).mcpServers)).toEqual([
      'other',
      'aero-orca'
    ])
    expect((await readClaudeDesktopLink(host)).projectPath).toBe('/work/second')

    expect((await unlinkClaudeDesktop(host)).state.linked).toBe(false)
    expect(await read('classic')).toBe(USER_CONFIG)
    expect((await readdir(dir('classic'))).sort()).toEqual([FILE, `${FILE}.bak`])
  })

  it.each([
    ['a cut-off file', '{ "mcpServers": { "other": {} }'],
    ['comments', '{\n  // mine\n  "mcpServers": {}\n}'],
    ['a list', '[]'],
    ['servers that are not an object', '{ "mcpServers": [] }'],
    ['a crash’s zeros', '\0\0\0\0']
  ])('refuses %s and writes no file at all', async (_name, broken) => {
    await writeFile(file('classic'), USER_CONFIG)
    await writeFile(file('store'), broken)

    const linked = await linkClaudeDesktop(host, '/work/project')
    const unlinked = await unlinkClaudeDesktop(host)

    expect(linked.failure).toBe('malformed')
    expect(linked.state.malformedFile).toBe(file('store'))
    expect(unlinked.failure).toBe('malformed')
    expect(await read('classic')).toBe(USER_CONFIG)
    expect(await read('store')).toBe(broken)
    expect(await readdir(dir('classic'))).toEqual([FILE])
    expect(await readdir(dir('store'))).toEqual([FILE])
  })

  it('reports an entry another build wrote as one to refresh', async () => {
    await linkClaudeDesktop(host, '/work/project')
    const moved = { ...host, launcher: join(root, 'other-launcher') }
    expect(await readClaudeDesktopLink(moved)).toMatchObject({ linked: true, current: false })
  })

  it('finds the Store app’s folder and skips the one its data was moved out of', async () => {
    const data = join(root, 'Claude-Data', 'claude_abc123')
    const left = join(root, 'Packages', 'Claude_abc123', 'LocalCache', 'Roaming', 'Claude')
    const older = join(root, 'Packages', 'Claude_def456', 'LocalCache', 'Roaming', 'Claude')
    for (const path of [data, left, older, join(root, 'Packages', 'Other_abc123')]) {
      await mkdir(path, { recursive: true })
    }
    await writeFile(join(root, 'Claude-Data', 'README.txt'), '')
    await writeFile(join(left, '.user-data-left.claude_abc123'), '')

    const env = { LOCALAPPDATA: root, APPDATA: join(root, 'roaming') }
    expect(await claudeDesktopConfigDirs('win32', env)).toEqual([
      join(root, 'roaming', 'Claude'),
      data,
      older
    ])
  })

  it('follows the app to a new launcher, and only where this profile is linked', async () => {
    await writeFile(file('classic'), USER_CONFIG)
    const moved = { ...host, launcher: join(root, 'next', 'orca-launcher') }
    await refreshClaudeDesktopLink(moved)
    expect(await read('classic')).toBe(USER_CONFIG)
    expect(await readdir(dir('store'))).toEqual([])

    await linkClaudeDesktop(host, '/work/project')
    await writeFile(file('store'), '{ "mcpServers": ')
    const linked = await read('classic')
    await refreshClaudeDesktopLink({ ...moved, userDataPath: dir('other-profile') })
    expect(await read('classic')).toBe(linked)

    await refreshClaudeDesktopLink(moved)
    expect(await read('classic')).toBe(
      linked.replace(JSON.stringify(host.launcher), JSON.stringify(moved.launcher))
    )
    expect(await read('store')).toBe('{ "mcpServers": ')
  })

  it('keeps the user’s edits to the entry through an app start and a new Connect', async () => {
    const edited = {
      command: host.launcher,
      args: ['aero', 'mcp', '--read-only', '--path=/work/project', '--future'],
      env: { ORCA_USER_DATA_PATH: dir('profile'), NODE_OPTIONS: '--max-old-space-size=512' },
      disabled: true
    }
    const saved = async () => JSON.parse(await read('classic')).mcpServers['aero-orca']
    await writeFile(file('classic'), JSON.stringify({ mcpServers: { 'aero-orca': edited } }))
    const next = join(root, 'next', 'orca-launcher')
    await mkdir(join(root, 'next'))
    await writeFile(next, '')

    await refreshClaudeDesktopLink({ ...host, launcher: next })
    expect(await saved()).toEqual({ ...edited, command: next })

    const { state } = await linkClaudeDesktop({ ...host, launcher: next }, '/work/second')
    expect(await saved()).toEqual({
      command: next,
      args: ['aero', 'mcp', '--read-only', '--path', '/work/second', '--future'],
      env: { ORCA_USER_DATA_PATH: dir('profile'), NODE_OPTIONS: '--max-old-space-size=512' },
      disabled: true
    })
    expect(state).toMatchObject({ projectPath: '/work/second', current: true })
  })

  it('recognises the linked repo when Orca knows it through a junction', async () => {
    const real = join(await realpath(root), 'project')
    await mkdir(real)
    await symlink(real, dir('alias'), 'junction')
    const repo = { id: 'repo-1', path: dir('alias'), displayName: 'p', badgeColor: '', addedAt: 0 }
    const { state } = await linkClaudeDesktop(host, real)
    expect((await withProjects(state, [repo], [], { platform: 'linux' })).repoId).toBe('repo-1')
  })
})
