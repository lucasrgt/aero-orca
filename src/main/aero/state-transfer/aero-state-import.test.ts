import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  isAeroAutonomyArmed,
  mutateAeroAutonomyAsOwner,
  mutateAeroAutonomyControl,
  readAeroAutonomyControl
} from '../autonomy/aero-autonomy-store'
import { AeroScheduledMessagesStore } from '../aero-scheduled-messages-store'
import { readAeroDataStoreEntries } from '../data-store/aero-data-store-file'
import { defaultAeroAgentModes } from '../../../shared/aero/aero-agent-modes'
import {
  parseAeroStateFile,
  type AeroStateFile,
  type AeroWindowSettings
} from '../../../shared/aero/state-transfer/aero-state-file'
import { AERO_STATE_BACKUP_DIR } from './aero-state-backup'
import { applyAeroStateImport, previewAeroStateImport } from './aero-state-import'
import { renderAeroState, snapshotAeroState, type AeroStateHost } from './aero-state-snapshot'

const window: AeroWindowSettings = {
  chatCleanup: { enabled: false, idleDays: 3 },
  quotaAlerts: { session: 90, weekly: 98 },
  sessionStrip: true,
  newChatDialog: false
}
// ast-grep-ignore: test-no-wall-clock -- the import compares the time with the real clock
const message = (id: string, text: string, runAt = Date.now() + 3_600_000) => ({
  id,
  sessionId: 's',
  worktreeId: 'w',
  text,
  runAt,
  createdAt: 1
})
let root: string
let project: string
let host: AeroStateHost

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-state-'))
  project = join(root, 'project')
  const dataDirectory = join(root, 'profile')
  await mkdir(project)
  await mkdir(dataDirectory)
  let quickCapture = true
  let modes = defaultAeroAgentModes()
  let rotation = false
  const scheduled = new AeroScheduledMessagesStore(null, () => undefined)
  host = {
    dataDirectory,
    readQuickCapture: () => quickCapture,
    setQuickCapture: async (enabled) => {
      quickCapture = enabled
    },
    readLoopRotation: async () => rotation,
    setLoopRotation: async (enabled) => {
      rotation = enabled
    },
    readAgentModes: () => modes,
    writeAgentModes: async (next) => {
      modes = next
    },
    readScheduled: () => scheduled.read(),
    addScheduled: (next) => scheduled.add(next),
    removeScheduled: (id) => scheduled.remove(id)
  }
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function exported(change: (file: AeroStateFile) => void = () => {}): Promise<AeroStateFile> {
  const parsed = parseAeroStateFile(
    renderAeroState((await snapshotAeroState(host, window)).sections)
  )
  if (!parsed.ok) {
    throw new Error(parsed.failure)
  }
  change(parsed.file)
  return parsed.file
}
const backups = () => readdir(join(host.dataDirectory, AERO_STATE_BACKUP_DIR)).catch(() => [])
const levelOf = async () =>
  Object.values((await readAeroAutonomyControl(host.dataDirectory)).grants)[0] ?? 'off'

describe('parseAeroStateFile', () => {
  it('refuses anything that is not exactly this format', async () => {
    const good = await exported()
    const refused = (value: unknown) => {
      const parsed = parseAeroStateFile(typeof value === 'string' ? value : JSON.stringify(value))
      return parsed.ok ? 'accepted' : parsed.failure
    }
    expect(refused(good)).toBe('accepted')
    expect(refused('{"format":')).toBe('not-aero')
    expect(refused({ ...good, format: 'other' })).toBe('not-aero')
    expect(refused({ ...good, version: 2 })).toBe('other-version')
    expect(refused({ ...good, extra: 1 })).toBe('invalid')
    expect(refused({ ...good, sections: { ...good.sections, stop: false } })).toBe('invalid')
    const autonomy = { ...good.sections.autonomy, grants: { [project]: 'root' } }
    expect(refused({ ...good, sections: { ...good.sections, autonomy } })).toBe('invalid')
    expect(refused(' '.repeat(2 * 1024 * 1024 + 1))).toBe('too-big')
  })
})

describe('snapshotAeroState', () => {
  it('leaves out messages that carry a credential', async () => {
    host.addScheduled(message('plain', 'run the tests'))
    host.addScheduled(message('key', `use ghp_${'a1'.repeat(15)}`))
    host.addScheduled(message('assigned', 'log in with password=hunter2'))
    host.addScheduled(
      message('jwt', `use eyJ${'a1'.repeat(8)}.${'b2'.repeat(8)}.${'c3'.repeat(8)}`)
    )
    host.addScheduled(message('npm', `publish with npm_${'a1'.repeat(18)}`))
    host.addScheduled(message('url', 'clone https://bob:s3cr3t!x@host.example/a.git'))

    const { sections, leftOut } = await snapshotAeroState(host, window)

    expect(sections.scheduled.map(({ id }) => id)).toEqual(['plain'])
    expect(leftOut).toBe(5)
  })
})

describe('applyAeroStateImport', () => {
  const grant = (level: 'suggest' | 'merge') =>
    mutateAeroAutonomyControl(host.dataDirectory, project, { action: 'grant', level, note: '' })
  const savedBackup = async () => {
    const [name] = (await backups()).toSorted().toReversed()
    const saved = parseAeroStateFile(
      await readFile(join(host.dataDirectory, AERO_STATE_BACKUP_DIR, name), 'utf8')
    )
    if (!saved.ok) {
      throw new Error(saved.failure)
    }
    return saved.file
  }

  it('writes nothing on preview, and importing the backup puts the old state back', async () => {
    await mutateAeroAutonomyControl(host.dataDirectory, '', {
      action: 'stop',
      engaged: true,
      note: 'mine'
    })
    const store = join(root, 'store')
    await mkdir(store)
    host.addScheduled(message('mine', 'keep me'))
    const text = `hello ${'x'.repeat(500)}`
    const file = await exported(({ sections }) => {
      sections.autonomy.reportOnly[join(root, 'gone')] = true
      sections.agentModes.economy = true
      sections.quickCapture = false
      sections.dataStores.push({ project, store })
      sections.scheduled.push(message('later', text), message('old', 'late', 5))
    })

    const plan = await previewAeroStateImport(host, file, window)

    expect(plan.changes).toHaveLength(4)
    expect(plan.changes).toContainEqual(
      expect.objectContaining({ area: 'data-store', before: null, after: store })
    )
    expect(plan.changes).toContainEqual(expect.objectContaining({ text, sessionId: 's' }))
    expect(plan.skipped.map(({ reason }) => reason)).toEqual(['missing-folder', 'past'])
    expect(host.readScheduled()).toHaveLength(1)
    expect(await backups()).toEqual([])

    expect((await applyAeroStateImport(host, plan.id, window)).status).toBe('applied')
    expect(host.readAgentModes().economy).toBe(true)
    expect(host.readQuickCapture()).toBe(false)
    expect(host.readScheduled().map(({ id }) => id)).toEqual(['mine', 'later'])
    expect(await readAeroDataStoreEntries(host.dataDirectory)).toHaveLength(1)
    // Stop is the owner's brake: no file may release it.
    expect((await readAeroAutonomyControl(host.dataDirectory)).stop.engaged).toBe(true)

    const undo = await previewAeroStateImport(host, await savedBackup(), window)
    expect((await applyAeroStateImport(host, undo.id, window)).status).toBe('applied')
    expect(host.readAgentModes().economy).toBe(false)
    expect(host.readQuickCapture()).toBe(true)
    expect(host.readScheduled().map(({ id }) => id)).toEqual(['mine'])
    expect(await readAeroDataStoreEntries(host.dataDirectory)).toEqual([])
  })

  it('never raises authority, not even from its own backup', async () => {
    await grant('merge')
    await mutateAeroAutonomyAsOwner(host.dataDirectory, {
      action: 'spend-caps',
      caps: { daily: 10, loop: null, agent: 5 },
      note: ''
    })
    await mutateAeroAutonomyControl(host.dataDirectory, '', { action: 'budget', pct: 30, note: '' })
    const authority = async () => (await exported()).sections
    const before = await authority()
    const raising = await exported(({ sections }) => {
      const { autonomy, agentModes } = sections
      for (const key of Object.keys(autonomy.grants)) {
        autonomy.grants[key] = 'deploy'
      }
      autonomy.weeklyPct = 90
      autonomy.spendCaps = { daily: null, loop: null, agent: 6 }
      Object.assign(agentModes, { noHesitation: true, autoDecide: true, autoFollowUp: true })
      agentModes.ship = 'push'
      sections.loopRotation = true
    })

    const plan = await previewAeroStateImport(host, raising, window)
    expect(plan.changes).toEqual([])
    expect(plan.withheld).toHaveLength(9)
    await applyAeroStateImport(host, plan.id, window)
    expect(await authority()).toEqual(before)

    const lowering = await exported(({ sections }) => {
      for (const key of Object.keys(sections.autonomy.grants)) {
        sections.autonomy.grants[key] = 'suggest'
      }
      // No weekly budget runs nothing at all.
      sections.autonomy.weeklyPct = null
      sections.autonomy.spendCaps = { daily: 4, loop: 1, agent: 5 }
    })
    const lower = await previewAeroStateImport(host, lowering, window)
    expect(lower.withheld).toEqual([])
    expect((await applyAeroStateImport(host, lower.id, window)).status).toBe('applied')
    const lowered = await authority()
    expect(lowered.autonomy).toEqual(lowering.sections.autonomy)

    const undo = await previewAeroStateImport(host, await savedBackup(), window)
    expect(undo.changes).toEqual([])
    expect(undo.withheld).toHaveLength(4)
    await applyAeroStateImport(host, undo.id, window)
    expect((await authority()).autonomy).toEqual(lowered.autonomy)
  })

  it('moves no data folder of a project with a grant or a policy, but a restore removes one', async () => {
    const store = join(root, 'store')
    await mkdir(store)
    await writeFile(join(store, 'autopilot.toml'), 'level = "merge"')
    const file = await exported(({ sections }) => sections.dataStores.push({ project, store }))
    const plan = () => previewAeroStateImport(host, file, window)
    const mapping = { area: 'data-store', before: null, after: store }

    const policy = join(project, '.aerofortress', 'autopilot.toml')
    await mkdir(join(project, '.aerofortress'))
    await writeFile(policy, 'level = "suggest"')
    expect(await plan()).toMatchObject({ changes: [], withheld: [mapping] })
    await rm(policy)

    const free = await plan()
    expect(free).toMatchObject({ changes: [mapping], withheld: [] })
    expect((await applyAeroStateImport(host, free.id, window)).status).toBe('applied')
    await grant('merge')
    const undo = await previewAeroStateImport(host, await savedBackup(), window)
    expect((await applyAeroStateImport(host, undo.id, window)).status).toBe('applied')
    expect(await readAeroDataStoreEntries(host.dataDirectory)).toEqual([])

    const granted = await plan()
    expect(granted).toMatchObject({ changes: [], withheld: [mapping] })
    await applyAeroStateImport(host, granted.id, window)
    expect(await readAeroDataStoreEntries(host.dataDirectory)).toEqual([])
  })

  it('exports what was saved and puts nothing in force before the owner resumes', async () => {
    await grant('merge')
    const saved = await readFile(join(host.dataDirectory, 'aero-autonomy', 'control.json'), 'utf8')
    // Another folder is a started app: the files are there and this process has read none of them.
    host.dataDirectory = join(root, 'restarted')
    await mkdir(join(host.dataDirectory, 'aero-autonomy'), { recursive: true })
    await writeFile(join(host.dataDirectory, 'aero-autonomy', 'control.json'), saved)

    const file = await exported(({ sections }) => {
      sections.autonomy.spendCaps.daily = 3
    })
    expect(Object.values(file.sections.autonomy.grants)).toEqual(['merge'])
    const plan = await previewAeroStateImport(host, file, window)
    expect((await applyAeroStateImport(host, plan.id, window)).status).toBe('applied')

    expect((await exported()).sections.autonomy).toEqual(file.sections.autonomy)
    expect(await isAeroAutonomyArmed(host.dataDirectory)).toBe(false)
    expect(await levelOf()).toBe('off')
  })

  it.runIf(process.platform === 'win32')('opens no network, WSL or device path', async () => {
    const far = [
      '\\\\server.invalid\\share',
      '//server.invalid/a',
      '\\\\wsl$\\x\\home',
      '\\\\?\\UNC\\s\\a'
    ]
    const file = await exported(({ sections }) => {
      far.forEach((path) => (sections.autonomy.reportOnly[path] = true))
      sections.dataStores.push({ project, store: far[0] }, { project: far[1], store: root })
    })
    const plan = await previewAeroStateImport(host, file, window)
    expect(plan.changes).toEqual([])
    expect(plan.skipped.map(({ reason }) => reason)).toEqual(Array(6).fill('not-local'))
  })

  it('refuses when the state moved since the preview, and shows the new plan', async () => {
    const file = await exported(({ sections }) => {
      sections.autonomy.grants[project] = 'suggest'
    })
    await grant('suggest')
    const plan = await previewAeroStateImport(host, file, window)
    await grant('merge')

    const result = await applyAeroStateImport(host, plan.id, window)

    expect(result).toMatchObject({
      status: 'changed',
      plan: { changes: [{ area: 'grant', before: 'merge', after: 'suggest' }] }
    })
    expect(await levelOf()).toBe('merge')
    expect(await backups()).toEqual([])
    await expect(applyAeroStateImport(host, plan.id, window)).rejects.toThrow('no longer open')
  })

  it('changes nothing when the backup cannot be written', async () => {
    const file = await exported(({ sections }) => {
      sections.agentModes.economy = true
    })
    await writeFile(join(host.dataDirectory, AERO_STATE_BACKUP_DIR), 'in the way')
    const plan = await previewAeroStateImport(host, file, window)

    expect(await applyAeroStateImport(host, plan.id, window)).toEqual({ status: 'no-backup' })
    expect(host.readAgentModes().economy).toBe(false)
  })
})
