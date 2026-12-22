import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { mutateAeroAutonomyAsOwner } from '../autonomy/aero-autonomy-store'
import { startAeroSpendLedger } from '../autonomy/aero-spend-ledger'
import { aeroPathKey } from '../data-store/aero-data-store-file'
import {
  clearAeroDataStore,
  setAeroDataStores,
  validateAeroDataStore
} from '../data-store/aero-data-store-mapping'
import { AERO_LATER_MAX_MS } from '../../../shared/aero/aero-later-command'
import type {
  AeroAutonomyTransfer,
  AeroStateAdded,
  AeroStateApplyResult,
  AeroStateChange,
  AeroStateFile,
  AeroStateImportPlan,
  AeroStateSections,
  AeroStateSkip,
  AeroStateValue,
  AeroWindowSettings
} from '../../../shared/aero/state-transfer/aero-state-file'
import {
  hasAeroAuthority,
  raisesAeroGrant,
  raisesAeroSetting,
  withoutRaisedAeroAuthority
} from './aero-state-authority'
import { writeAeroStateBackup } from './aero-state-backup'
import { aeroStateProjectKey, snapshotAeroState, type AeroStateHost } from './aero-state-snapshot'

const EXCERPT = 120

type Prepared = {
  plan: Omit<AeroStateImportPlan, 'id'>
  current: AeroStateSections
  next: AeroStateSections
  /** What a backup being restored takes away: added by the import it was written for. */
  remove: AeroStateAdded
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

/** False for a network, WSL or device path: only looking at one can contact a server or start a distro. */
function isLocalPath(path: string): boolean {
  return process.platform === 'win32'
    ? /^[a-z]:[\\/]/i.test(path)
    : isAbsolute(path) && !path.startsWith('//')
}

async function isFolder(path: string): Promise<boolean> {
  return (
    isLocalPath(path) &&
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
  const withheld: AeroStateChange[] = []
  const skipped: AeroStateSkip[] = []
  const skipFolder = (area: AeroStateSkip['area'], subject: string) =>
    skipped.push({ area, subject, reason: isLocalPath(subject) ? 'missing-folder' : 'not-local' })

  const before = new Map(settingValues(current))
  for (const [key, after] of settingValues(given)) {
    const was = before.get(key) ?? null
    if (was !== after) {
      const list = raisesAeroSetting(key, was, after) ? withheld : changes
      list.push({ area: 'setting', key, before: was, after })
    }
  }

  const allowed = withoutRaisedAeroAuthority(current, given)
  const autonomy: AeroAutonomyTransfer = {
    ...allowed.autonomy,
    grants: { ...current.autonomy.grants },
    reportOnly: { ...current.autonomy.reportOnly }
  }
  for (const [project, after] of Object.entries(given.autonomy.grants)) {
    const key = aeroStateProjectKey(project)
    const was = current.autonomy.grants[key] ?? 'off'
    if (was === after) {
      continue
    }
    if (raisesAeroGrant(was, after)) {
      withheld.push({ area: 'grant', subject: project, before: was, after })
      continue
    }
    if (!(await isFolder(project))) {
      skipFolder('grant', project)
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
      skipFolder('report-only', project)
      continue
    }
    autonomy.reportOnly[key] = after
    changes.push({ area: 'report-only', subject: project, before: was, after })
  }

  const dataStores: AeroStateSections['dataStores'] = []
  for (const { project, store } of given.dataStores) {
    if (!(await isFolder(project))) {
      skipFolder('data-store', project)
      continue
    }
    if (!isLocalPath(store)) {
      skipped.push({ area: 'data-store', subject: project, reason: 'not-local' })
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
    const change: AeroStateChange = {
      area: 'data-store',
      subject: entry.project,
      before: known?.store ?? null,
      after: entry.store
    }
    if (await hasAeroAuthority(current, entry.project)) {
      withheld.push(change)
      continue
    }
    dataStores.push(entry)
    changes.push(change)
  }

  const remove: AeroStateAdded = { dataStores: [], scheduled: [] }
  for (const { project, store } of file.added?.dataStores ?? []) {
    const mapped = current.dataStores.find(
      (entry) =>
        aeroPathKey(entry.project) === aeroPathKey(project) &&
        aeroPathKey(entry.store) === aeroPathKey(store)
    )
    if (mapped) {
      remove.dataStores.push(mapped)
      changes.push({
        area: 'data-store',
        subject: mapped.project,
        before: mapped.store,
        after: null
      })
    }
  }

  const scheduled: AeroStateSections['scheduled'] = []
  const waiting = host.readScheduled()
  for (const id of new Set(file.added?.scheduled)) {
    const message = waiting.find((entry) => entry.id === id)
    if (message) {
      const { text, sessionId, runAt } = message
      remove.scheduled.push(id)
      changes.push({ area: 'scheduled', text, sessionId, runAt, removed: true })
    }
  }
  const known = new Set(waiting.map((message) => message.id))
  for (const message of given.scheduled) {
    if (known.has(message.id)) {
      continue
    }
    known.add(message.id)
    const wait = message.runAt - Date.now()
    if (wait <= 0 || wait > AERO_LATER_MAX_MS) {
      const subject = message.text.slice(0, EXCERPT)
      skipped.push({ area: 'scheduled', subject, reason: wait <= 0 ? 'past' : 'too-far' })
      continue
    }
    scheduled.push(message)
    const { text, sessionId, runAt } = message
    changes.push({ area: 'scheduled', text, sessionId, runAt, removed: false })
  }

  return {
    plan: { exportedAt: file.exportedAt, changes, withheld, skipped },
    current,
    next: { ...given, ...allowed, autonomy, dataStores, scheduled },
    remove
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
  const backup = await writeAeroStateBackup(host, prepared)
  if (!backup) {
    return { status: 'no-backup' }
  }
  const { current, next, remove } = prepared
  try {
    for (const { project } of remove.dataStores) {
      await clearAeroDataStore(project, host.dataDirectory)
    }
    if (next.dataStores.length > 0) {
      await setAeroDataStores(next.dataStores, host.dataDirectory)
    }
    if (!isDeepStrictEqual(next.autonomy, current.autonomy)) {
      await startAeroSpendLedger(host.dataDirectory)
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
    remove.scheduled.forEach((id) => host.removeScheduled(id))
    for (const message of next.scheduled) {
      host.addScheduled(message)
    }
  } catch (error) {
    console.error('[aero] An import stopped partway:', error)
    return { status: 'partial', backup }
  }
  return { status: 'applied', backup, window: next.window }
}
