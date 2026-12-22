import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { mutateAeroAutonomyAsOwner } from '../autonomy/aero-autonomy-store'
import { aeroPathKey } from '../data-store/aero-data-store-file'
import { setAeroDataStores, validateAeroDataStore } from '../data-store/aero-data-store-mapping'
import { AERO_LATER_MAX_MS } from '../../../shared/aero/aero-later-command'
import {
  parseAeroStateFile,
  type AeroAutonomyTransfer,
  type AeroStateApplyResult,
  type AeroStateChange,
  type AeroStateFile,
  type AeroStateImportPlan,
  type AeroStateSections,
  type AeroStateSkip,
  type AeroStateValue,
  type AeroWindowSettings
} from '../../../shared/aero/state-transfer/aero-state-file'
import {
  aeroStateProjectKey,
  renderAeroState,
  snapshotAeroState,
  type AeroStateHost
} from './aero-state-snapshot'

export const AERO_STATE_BACKUP_DIR = 'aero-backups'
const EXCERPT = 120

type Prepared = {
  plan: Omit<AeroStateImportPlan, 'id'>
  current: AeroStateSections
  next: AeroStateSections
}

/** `chatCleanup.enabled`-style names for every plain setting, in the order they are shown. */
function settingValues(sections: AeroStateSections): [string, AeroStateValue][] {
  const { window, agentModes, autonomy } = sections
  const group = (name: string, values: Record<string, AeroStateValue>) =>
    Object.entries(values).map(([key, value]): [string, AeroStateValue] => [
      `${name}.${key}`,
      value
    ])
  return [
    ...group('chatCleanup', window.chatCleanup),
    ...group('quotaAlerts', window.quotaAlerts),
    ['sessionStrip', window.sessionStrip],
    ['newChatDialog', window.newChatDialog],
    ['quickCapture', sections.quickCapture],
    ['loopRotation', sections.loopRotation],
    ...group('agentModes', agentModes),
    ['autonomy.weeklyPct', autonomy.weeklyPct],
    ['autonomy.freePct', autonomy.freePct],
    ...group('spendCaps', autonomy.spendCaps)
  ]
}

async function isFolder(path: string): Promise<boolean> {
  return (
    isAbsolute(path) &&
    (await stat(path).then(
      (found) => found.isDirectory(),
      () => false
    ))
  )
}

/** What the file would change here. Only names in the file change; everything else stays as it is. */
async function prepare(
  host: AeroStateHost,
  file: AeroStateFile,
  window: AeroWindowSettings
): Promise<Prepared> {
  const { sections: current } = await snapshotAeroState(host, window)
  const given = file.sections
  const changes: AeroStateChange[] = []
  const skipped: AeroStateSkip[] = []

  const before = new Map(settingValues(current))
  for (const [key, after] of settingValues(given)) {
    const was = before.get(key) ?? null
    if (was !== after) {
      changes.push({ area: 'setting', key, before: was, after })
    }
  }

  const autonomy: AeroAutonomyTransfer = {
    ...given.autonomy,
    grants: { ...current.autonomy.grants },
    reportOnly: { ...current.autonomy.reportOnly }
  }
  for (const [project, after] of Object.entries(given.autonomy.grants)) {
    const key = aeroStateProjectKey(project)
    const was = current.autonomy.grants[key] ?? 'off'
    if (was === after) {
      continue
    }
    if (!(await isFolder(project))) {
      skipped.push({ area: 'grant', subject: project, reason: 'missing-folder' })
      continue
    }
    autonomy.grants[key] = after
    changes.push({ area: 'grant', subject: project, before: was, after })
  }
  for (const [project, after] of Object.entries(given.autonomy.reportOnly)) {
    const key = aeroStateProjectKey(project)
    const was = current.autonomy.reportOnly[key] === true
    if (was === after) {
      continue
    }
    if (!(await isFolder(project))) {
      skipped.push({ area: 'report-only', subject: project, reason: 'missing-folder' })
      continue
    }
    autonomy.reportOnly[key] = after
    changes.push({ area: 'report-only', subject: project, before: was, after })
  }

  const dataStores: AeroStateSections['dataStores'] = []
  for (const { project, store } of given.dataStores) {
    if (!(await isFolder(project))) {
      skipped.push({ area: 'data-store', subject: project, reason: 'missing-folder' })
      continue
    }
    const entry = await validateAeroDataStore(project, store).catch(() => null)
    if (!entry) {
      skipped.push({ area: 'data-store', subject: project, reason: 'store-unusable' })
      continue
    }
    const known = current.dataStores.find(
      (mapped) => aeroPathKey(mapped.project) === aeroPathKey(entry.project)
    )
    if (known && aeroPathKey(known.store) === aeroPathKey(entry.store)) {
      continue
    }
    dataStores.push(entry)
    changes.push({
      area: 'data-store',
      subject: entry.project,
      before: known ? 'other' : 'none',
      after: 'mapped'
    })
  }

  const scheduled: AeroStateSections['scheduled'] = []
  const known = new Set(host.readScheduled().map((message) => message.id))
  for (const message of given.scheduled) {
    if (known.has(message.id)) {
      continue
    }
    known.add(message.id)
    const subject = message.text.slice(0, EXCERPT)
    const wait = message.runAt - Date.now()
    if (wait <= 0 || wait > AERO_LATER_MAX_MS) {
      skipped.push({ area: 'scheduled', subject, reason: wait <= 0 ? 'past' : 'too-far' })
      continue
    }
    scheduled.push(message)
    changes.push({ area: 'scheduled', subject, runAt: message.runAt })
  }

  return {
    plan: { exportedAt: file.exportedAt, changes, skipped },
    current,
    next: { ...given, autonomy, dataStores, scheduled }
  }
}

/**
 * The state about to be replaced, in the export format so importing it puts it back. What the import
 * adds is written as off, or restoring would leave a new grant in place. Null when it cannot be kept.
 */
async function writeBackup(
  host: AeroStateHost,
  { current, next }: Prepared
): Promise<string | null> {
  const added = <T>(after: Record<string, T>, off: T) =>
    Object.fromEntries(Object.keys(after).map((key) => [key, off]))
  const text = renderAeroState({
    ...current,
    autonomy: {
      ...current.autonomy,
      grants: { ...added(next.autonomy.grants, 'off' as const), ...current.autonomy.grants },
      reportOnly: { ...added(next.autonomy.reportOnly, false), ...current.autonomy.reportOnly }
    }
  })
  const directory = join(host.dataDirectory, AERO_STATE_BACKUP_DIR)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
  const path = join(directory, `aero-state-${stamp}-${randomUUID().slice(0, 8)}.json`)
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const handle = await open(path, 'wx', 0o600)
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    return parseAeroStateFile(await readFile(path, 'utf8')).ok ? path : null
  } catch {
    return null
  }
}

let pending: { id: string; file: AeroStateFile; seen: string } | null = null

const fingerprint = ({ plan, current }: Prepared) => JSON.stringify([plan, current])

export async function previewAeroStateImport(
  host: AeroStateHost,
  file: AeroStateFile,
  window: AeroWindowSettings
): Promise<AeroStateImportPlan> {
  const prepared = await prepare(host, file, window)
  const id = randomUUID()
  pending = { id, file, seen: fingerprint(prepared) }
  return { id, ...prepared.plan }
}

/** Applies the previewed import, only if nothing moved since and the replaced state is safely kept. */
export async function applyAeroStateImport(
  host: AeroStateHost,
  id: string,
  window: AeroWindowSettings
): Promise<AeroStateApplyResult> {
  if (pending?.id !== id) {
    throw new Error('This import is no longer open; choose the file again')
  }
  const { file, seen } = pending
  // Taken before the first await, so a second click cannot apply it twice.
  pending = null
  const prepared = await prepare(host, file, window)
  if (fingerprint(prepared) !== seen) {
    return { status: 'changed', plan: await previewAeroStateImport(host, file, window) }
  }
  const backup = await writeBackup(host, prepared)
  if (!backup) {
    return { status: 'no-backup' }
  }
  const { current, next } = prepared
  try {
    if (next.dataStores.length > 0) {
      await setAeroDataStores(next.dataStores, host.dataDirectory)
    }
    if (!isDeepStrictEqual(next.autonomy, current.autonomy)) {
      await mutateAeroAutonomyAsOwner(host.dataDirectory, {
        action: 'import',
        expected: current.autonomy,
        next: next.autonomy,
        note: ''
      })
    }
    await host.writeAgentModes(next.agentModes)
    if (next.quickCapture !== current.quickCapture) {
      await host.setQuickCapture(next.quickCapture)
    }
    if (next.loopRotation !== current.loopRotation) {
      await host.setLoopRotation(next.loopRotation)
    }
    for (const message of next.scheduled) {
      host.addScheduled(message)
    }
  } catch (error) {
    console.error('[aero] An import stopped partway:', error)
    return { status: 'partial', backup }
  }
  return { status: 'applied', backup, window: next.window }
}
