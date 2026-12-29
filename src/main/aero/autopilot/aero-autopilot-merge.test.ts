import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test, expect } from 'vitest'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { mergeAeroVerifiedCommit, type AeroVerifiedMergeContext } from './aero-autopilot-merge'

// Real git: about twenty spawns, each slow on a busy Windows machine.
test('verified merge preserves exact tree and parents and refuses a concurrent base advance atomically', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-merge-cas-')),
    source = join(root, 'source'),
    remote = join(root, 'remote.git')
  await mkdir(source)
  const git = (path: string, args: string[]) =>
    runAeroAutopilotGit(path, args).then((s) => s.trim())
  try {
    await git(source, ['init', '-b', 'main'])
    await git(source, ['config', 'user.name', 'Isolated verification'])
    await git(source, ['config', 'user.email', 'verification@example.invalid'])
    await writeFile(join(source, 'value'), 'before')
    await git(source, ['add', '.'])
    await git(source, ['commit', '-m', 'Base'])
    const base = await git(source, ['rev-parse', 'HEAD'])
    await writeFile(join(source, 'value'), 'verified')
    await git(source, ['commit', '-am', 'Candidate'])
    const head = await git(source, ['rev-parse', 'HEAD'])
    await git(source, ['clone', '--bare', source, remote])
    await git(remote, ['update-ref', 'refs/heads/main', base])
    const context: AeroVerifiedMergeContext = {
      source,
      receipt: {
        base_sha: base,
        base_branch: 'main',
        verification: { verified_sha: head },
        pr: 'https://github.com/fixture/project/pull/1'
      },
      remote: { pushUrl: remote },
      policy: { merge: { strategy: 'merge' } },
      assertCurrent: async () => {}
    }
    let prepared = ''
    const landed = await mergeAeroVerifiedCommit(context, async (sha) => {
      prepared = sha
    })
    expect(landed).toBe(prepared)
    expect(await git(remote, ['rev-parse', 'refs/heads/main'])).toBe(landed)
    expect(await git(remote, ['rev-parse', `${landed}^1`])).toBe(base)
    expect(await git(remote, ['rev-parse', `${landed}^2`])).toBe(head)
    expect(await git(remote, ['rev-parse', `${landed}^{tree}`])).toBe(
      await git(source, ['rev-parse', `${head}^{tree}`])
    )
    await git(remote, ['update-ref', 'refs/heads/main', base, landed])
    const concurrent = await git(source, [
      'commit-tree',
      `${base}^{tree}`,
      '-p',
      base,
      '-m',
      'Concurrent base'
    ])
    await git(source, ['push', remote, `${concurrent}:refs/heads/concurrent-fixture`])
    await expect(
      mergeAeroVerifiedCommit(context, async () => {
        await git(remote, ['update-ref', 'refs/heads/main', concurrent, base])
      })
    ).rejects.toThrow('failed')
    expect(await git(remote, ['rev-parse', 'refs/heads/main'])).toBe(concurrent)
    expect(await git(source, ['rev-parse', 'HEAD'])).toBe(head)
    expect(await readFile(join(source, 'value'), 'utf8')).toBe('verified')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)
