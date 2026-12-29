import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { inspectAeroProfile } from './aero-profile-inspection'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function profile() {
  const root = await mkdtemp(join(tmpdir(), 'aero-import-'))
  roots.push(root)
  await mkdir(join(root, 'sessions'))
  await writeFile(
    join(root, 'workspaces.json'),
    JSON.stringify([{ id: 'project', root: '/project' }])
  )
  return root
}

type Snapshot = (string | Snapshot)[][]

async function snapshot(root: string): Promise<Snapshot> {
  const files = (await readdir(root)).sort()
  return Promise.all(
    files.map(async (name) => {
      if (name === 'sessions') {
        return [name, await snapshot(join(root, name))]
      }
      return [
        name,
        createHash('sha256')
          .update(await readFile(join(root, name)))
          .digest('hex')
      ]
    })
  )
}

it('inspects the source without writing, exposes unmapped artifacts, and redacts contents', async () => {
  const root = await profile()
  await writeFile(join(root, 'telegram.json'), '{"token":"PRIVATE_TOKEN"}')
  await writeFile(
    join(root, 'sessions', 'chat.json'),
    JSON.stringify({
      id: 'chat',
      workspace: 'project',
      model: 'claude-opus-5-5',
      claudeSessionId: 'PRIVATE_PROVIDER_ID',
      claudeFresh: false,
      events: [{ type: 'text', text: 'PRIVATE_MESSAGE' }]
    })
  )
  await writeFile(join(root, 'sessions', 'chat.events.jsonl'), '{"type":"text"}\ninvalid\n')
  const before = await snapshot(root)
  const report = await inspectAeroProfile(root)
  expect(await snapshot(root)).toEqual(before)
  expect(report).toMatchObject({ writes: 0, readyForCutover: false, workspaceCount: 1 })
  expect(report.artifacts).toContainEqual({
    name: 'telegram.json',
    kind: 'file',
    disposition: 'unmapped',
    imported: false
  })
  expect(report.sessions.entries[0]).toMatchObject({
    session: { continuity: 'candidate', verified: false },
    sidecarIssue: true
  })
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE_/)
})

it('refuses to treat a Codex UI identity or an unregistered workspace as resumable', async () => {
  const root = await profile()
  await writeFile(
    join(root, 'sessions', 'chat.json'),
    JSON.stringify({
      id: 'chat',
      workspace: 'missing',
      model: 'gpt-6.1-sol',
      claudeSessionId: 'chat',
      claudeFresh: false
    })
  )
  const report = await inspectAeroProfile(root)
  expect(report.sessions.entries[0]).toMatchObject({
    session: {
      continuity: 'blocked',
      reasons: [
        'Workspace is not registered',
        'Codex provider identity matches the UI identity; recovery required'
      ]
    }
  })
})

it('rejects duplicate workspace identities and reports malformed sessions individually', async () => {
  const root = await profile()
  await writeFile(join(root, 'sessions', 'bad.json'), '{')
  expect((await inspectAeroProfile(root)).sessions.entries).toEqual([
    { file: 'bad.json', error: 'Session could not be safely read or parsed' }
  ])
  await writeFile(
    join(root, 'workspaces.json'),
    JSON.stringify([
      { id: 'same', root: '/one' },
      { id: 'same', root: '/two' }
    ])
  )
  await expect(inspectAeroProfile(root)).rejects.toThrow('Duplicate workspace identities')
})

it('refuses a linked sessions directory without reading its contents', async () => {
  const root = await profile()
  const outside = await mkdtemp(join(tmpdir(), 'aero-outside-'))
  roots.push(outside)
  await writeFile(join(outside, 'private.json'), '{"secret":"OUTSIDE_SECRET"}')
  await rm(join(root, 'sessions'), { recursive: true })
  await symlink(outside, join(root, 'sessions'), process.platform === 'win32' ? 'junction' : 'dir')
  const report = await inspectAeroProfile(root)
  expect(report.sessions).toEqual({ status: 'skipped', entries: [] })
  expect(JSON.stringify(report)).not.toContain('OUTSIDE_SECRET')
})
