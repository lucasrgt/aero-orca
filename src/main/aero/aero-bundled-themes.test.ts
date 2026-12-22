import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { bootstrapBundledPlugins } from '../plugins/bootstrap/plugin-bundled-bootstrap'
import { getUserPluginsDir } from '../plugins/discovery/plugin-discovery'
import type { PluginInstallSource } from '../../shared/plugins/installation/plugin-install-lockfile'
import { pluginInstallTrustError } from '../plugins/installation/plugin-install-trust'

const KEY = 'lucasrgt.frutiger-aero'
const bundled = (bundleId: string) => ({ kind: 'bundled', bundleId }) as const

it('ships the Aero themes at their pinned bytes and trusts no other plugin of that publisher', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'aero-bundled-themes-'))
  try {
    const result = await bootstrapBundledPlugins({
      root: resolve(import.meta.dirname, '../../../resources/plugins/launch'),
      userDataPath,
      hostVersion: '1.4.245'
    })
    expect(result.errors).toEqual([])
    expect(result.installed).toContain(KEY)
    const lock = await readFile(join(getUserPluginsDir(userDataPath), 'plugins.lock.json'), 'utf8')
    expect(JSON.parse(lock).plugins[KEY].source.kind).toBe('bundled')
  } finally {
    await rm(userDataPath, { recursive: true, force: true, maxRetries: 5 })
  }
  expect(pluginInstallTrustError(KEY, bundled(KEY))).toBeNull()
  expect(pluginInstallTrustError('lucasrgt.other', bundled('lucasrgt.other'))).toMatch(/bundled/)
  expect(pluginInstallTrustError(KEY, bundled('stablyai.orca-other'))).toMatch(/bundled/)
  const git: PluginInstallSource = {
    kind: 'git',
    url: 'https://github.com/lucasrgt/frutiger-aero',
    ref: ''
  }
  expect(pluginInstallTrustError(KEY, git)).toMatch(/part of the app/)
})
