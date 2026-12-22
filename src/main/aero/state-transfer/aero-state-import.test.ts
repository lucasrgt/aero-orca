import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mutateAeroAutonomyControl, readAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import { AeroScheduledMessagesStore } from '../aero-scheduled-messages-store'
import { readAeroDataStoreEntries } from '../data-store/aero-data-store-file'
import { defaultAeroAgentModes } from '../../../shared/aero/aero-agent-modes'
import {
  parseAeroStateFile,
  type AeroStateFile,
  type AeroWindowSettings
} from '../../../shared/aero/state-transfer/aero-state-file'
import {
  AERO_STATE_BACKUP_DIR,
  applyAeroStateImport,
  previewAeroStateImport
} from './aero-state-import'
import { renderAeroState, snapshotAeroState, type AeroStateHost } from './aero-state-snapshot'

const window: AeroWindowSettings = {
  chatCleanup: { enabled: false, idleDays: 3 },
  quotaAlerts: { session: 90, weekly: 98 },
  sessionStrip: true,
  newChatDialog: false
}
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
    addScheduled: (next) => scheduled.add(next)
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

    const { sections, leftOut } = await snapshotAeroState(host, window)

    expect(sections.scheduled.map(({ id }) => id)).toEqual(['plain'])
    expect(leftOut).toBe(2)
  })
})

describe('applyAeroStateImport', () => {
  it('writes nothing on preview, and importing the backup puts the old state back', async () => {
    await mutateAeroAutonomyControl(host.dataDirectory, '', {
      action: 'stop',
      engaged: true,
      note: 'mine'
    })
    const store = join(root, 'store')
    await mkdir(store)
    const file = await exported(({ sections }) => {
      sections.autonomy.grants[project] = 'merge'
      sections.autonomy.grants[join(root, 'gone')] = 'deploy'
      sections.autonomy.weeklyPct = 40
      sections.agentModes.economy = true
      sections.quickCapture = false
      sections.dataStores.push({ project, store })
      sections.scheduled.push(message('later', 'hello'), message('old', 'late', 5))
    })

    const plan = await previewAeroStateImport(host, file, window)

    expect(plan.changes).toHaveLength(6)
    expect(plan.skipped.map(({ reason }) => reason)).toEqual(['missing-folder', 'past'])
    expect(JSON.stringify(plan)).not.toContain(JSON.stringify(store).slice(1, -1))
    expect(await levelOf()).toBe('off')
    expect(await backups()).toEqual([])

    const result = await applyAeroStateImport(host, plan.id, window)

    expect(result.status).toBe('applied')
    expect(await levelOf()).toBe('merge')
    expect(host.readAgentModes().economy).toBe(true)
    expect(host.readQuickCapture()).toBe(false)
    expect(host.readScheduled().map(({ id }) => id)).toEqual(['later'])
    expect(await readAeroDataStoreEntries(host.dataDirectory)).toHaveLength(1)
    // Stop is the owner's brake: no file may release it.
    expect((await readAeroAutonomyControl(host.dataDirectory)).stop.engaged).toBe(true)

    const [backup] = await backups()
    const saved = parseAeroStateFile(
      await readFile(join(host.dataDirectory, AERO_STATE_BACKUP_DIR, backup), 'utf8')
    )
    if (!saved.ok) {
      throw new Error(saved.failure)
    }
    const undo = await previewAeroStateImport(host, saved.file, window)
    expect((await applyAeroStateImport(host, undo.id, window)).status).toBe('applied')
    expect(await levelOf()).toBe('off')
    expect(host.readAgentModes().economy).toBe(false)
    expect((await readAeroAutonomyControl(host.dataDirectory)).budget.weeklyPct).toBeNull()
  })

  it('refuses when the state moved since the preview, and shows the new plan', async () => {
    const file = await exported(({ sections }) => {
      sections.autonomy.grants[project] = 'merge'
    })
    const plan = await previewAeroStateImport(host, file, window)
    await mutateAeroAutonomyControl(host.dataDirectory, project, {
      action: 'grant',
      level: 'suggest',
      note: ''
    })

    const result = await applyAeroStateImport(host, plan.id, window)

    expect(result).toMatchObject({
      status: 'changed',
      plan: { changes: [{ area: 'grant', before: 'suggest', after: 'merge' }] }
    })
    expect(await levelOf()).toBe('suggest')
    expect(await backups()).toEqual([])
    await expect(applyAeroStateImport(host, plan.id, window)).rejects.toThrow('no longer open')
  })

  it('changes nothing when the backup cannot be written', async () => {
    const file = await exported(({ sections }) => {
      sections.autonomy.grants[project] = 'merge'
      sections.agentModes.economy = true
    })
    await writeFile(join(host.dataDirectory, AERO_STATE_BACKUP_DIR), 'in the way')
    const plan = await previewAeroStateImport(host, file, window)

    expect(await applyAeroStateImport(host, plan.id, window)).toEqual({ status: 'no-backup' })
    expect(await levelOf()).toBe('off')
    expect(host.readAgentModes().economy).toBe(false)
  })
})
