import { join } from 'node:path'
import { z } from 'zod'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import {
  AeroAutonomyControl,
  defaultAeroAutonomyControl
} from '../../../shared/aero/aero-autonomy-control'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { readGuardedFile, type AeroGuardedRead } from '../aero-workspace-files'
import { lastAeroOwnerLimits, savesAeroSpendCaps } from './aero-owner-mutation'

/** The private files that decide what unattended work may do: grants, Stop, starts, merges, answers. */
export const AERO_AUTHORITY_FILES = [
  'control',
  'decisions',
  'dispatch',
  'window-opener',
  'curator-switch',
  'intake'
] as const
export type AeroAuthorityFile = (typeof AERO_AUTHORITY_FILES)[number]

/**
 * This process's own copy, per private directory. A file is read once and is only the saved proposal
 * after that: what anything else writes to it is never read back while the app runs.
 */
const memory = new Map<string, Map<AeroAuthorityFile, string | null>>()
const armed = new Set<string>()

const pathOf = (root: string, name: AeroAuthorityFile) => join(root, `${name}.json`)
export const aeroAuthorityText = (reading: AeroGuardedRead): string | null | undefined =>
  reading.status === 'read' ? reading.text : reading.status === 'missing' ? null : undefined
const Curators = lazyZodSchema(() => z.object({ enabled: z.record(z.string(), z.literal(true)) }))
export const readAeroAuthorityDisk = async (root: string, name: AeroAuthorityFile) =>
  aeroAuthorityText(await readGuardedFile(root, pathOf(root, name)))

function held(root: string): Map<AeroAuthorityFile, string | null> {
  const known = memory.get(root) ?? new Map<AeroAuthorityFile, string | null>()
  memory.set(root, known)
  return known
}

/** Where the curator's switch was kept before it had its own file. */
async function formerCurators(root: string): Promise<string | null> {
  const text = aeroAuthorityText(await readGuardedFile(root, join(root, 'curator.json')))
  try {
    const { enabled } = Curators.parse(JSON.parse(text ?? ''))
    return Object.keys(enabled).length > 0 ? JSON.stringify({ version: 1, enabled }) : null
  } catch {
    return null
  }
}

/** Reads every file on the first use of any, so none is first read after a run could have changed it. */
async function load(root: string): Promise<Map<AeroAuthorityFile, string | null>> {
  const known = held(root)
  for (const name of AERO_AUTHORITY_FILES) {
    if (!known.has(name)) {
      const text = await readAeroAuthorityDisk(root, name)
      const first = name === 'curator-switch' && text === null ? await formerCurators(root) : text
      if (first !== undefined && !known.has(name)) {
        known.set(name, first)
      }
    }
  }
  armWhenNothingWaits(root, known)
  return known
}

export async function readAeroAuthorityFile(
  root: string,
  name: AeroAuthorityFile
): Promise<AeroGuardedRead> {
  const text = (await load(root)).get(name)
  return text === undefined
    ? readGuardedFile(root, pathOf(root, name))
    : text === null
      ? { status: 'missing' }
      : { status: 'read', text }
}

/** Lets a damaged file be repaired without a restart; an armed session keeps what it holds. */
export function forgetDamagedAeroAuthorityFile(root: string, name: AeroAuthorityFile): void {
  if (!armed.has(root)) {
    held(root).delete(name)
  }
}

const Engaged = lazyZodSchema(() => z.object({ stop: z.object({ engaged: z.literal(true) }) }))
function engaged(text: string | null | undefined): boolean {
  try {
    return typeof text === 'string' && Engaged.safeParse(JSON.parse(text)).success
  } catch {
    return false
  }
}
function engage(text: string | null): string {
  const control =
    text === null ? defaultAeroAutonomyControl() : AeroAutonomyControl.parse(JSON.parse(text))
  control.stop = {
    engaged: true,
    at: new Date().toISOString(),
    reason: 'Engaged outside the app'
  }
  return JSON.stringify(control, null, 2)
}

/** Stop is the one thing an outside writer may do. The caller holds the lock of the control file. */
export function honourAeroStopOnDisk(root: string, found: string | null | undefined): boolean {
  const known = held(root),
    text = known.get('control')
  if (text === undefined || !engaged(found) || engaged(text)) {
    return false
  }
  known.set('control', engage(text))
  return true
}

/** True when a Stop that this process did not write was just found on disk. */
export async function noticeAeroStopOnDisk(root: string): Promise<boolean> {
  const text = (await load(root)).get('control')
  if (
    text === undefined ||
    engaged(text) ||
    !engaged(await readAeroAuthorityDisk(root, 'control'))
  ) {
    return false
  }
  return withFileTransactionLock(join(root, 'control'), async () =>
    honourAeroStopOnDisk(root, await readAeroAuthorityDisk(root, 'control'))
  )
}

/**
 * Writes an authority file and this process's copy; the caller holds that file's transaction lock.
 * Resolves with what was on disk instead of this process's last text, or undefined.
 */
export async function writeAeroAuthorityFile(
  root: string,
  name: AeroAuthorityFile,
  text: string
): Promise<{ replaced: boolean }> {
  const known = await load(root)
  const found = await readAeroAuthorityDisk(root, name)
  const replaced = found !== known.get(name)
  const next =
    name === 'control' && engaged(found) && !engaged(known.get(name)) ? engage(text) : text
  await writePluginFileAtomically(pathOf(root, name), next, { mode: 0o600 })
  known.set(name, next)
  return { replaced }
}

const Opener = lazyZodSchema(() => z.object({ enabled: z.boolean() }))
const Suggesting = lazyZodSchema(() => z.object({ suggest: z.record(z.string(), z.literal(true)) }))

/** Nothing saved lets the app work or spend by itself, so there is nothing for the owner to resume. */
function isEmptyProposal(
  control: string | null,
  opener: string | null,
  curators: string | null,
  intake: string | null
): boolean {
  if (
    (intake !== null && Object.keys(Suggesting.parse(JSON.parse(intake)).suggest).length > 0) ||
    (opener !== null && Opener.parse(JSON.parse(opener)).enabled) ||
    (curators !== null && Object.keys(Curators.parse(JSON.parse(curators)).enabled).length > 0)
  ) {
    return false
  }
  if (control === null) {
    return true
  }
  const state = AeroAutonomyControl.parse(JSON.parse(control))
  return (
    Object.values(state.grants).every((level) => level === 'off') &&
    Object.keys(state.dispatch ?? {}).length === 0 &&
    state.budget.weeklyPct === null &&
    state.budget.temporary === null &&
    (state.credit?.approvedUntil ?? null) === null &&
    (state.credit?.freePct ?? 100) === 100 &&
    // The default is the loosest value: going back to it is only the owner's when the history says so.
    lastAeroOwnerLimits(state).freePct === 100 &&
    !savesAeroSpendCaps(state)
  )
}

/** A profile that starts with nothing to resume is armed at once: from here on only the owner adds. */
function armWhenNothingWaits(root: string, known: Map<AeroAuthorityFile, string | null>): void {
  const control = known.get('control'),
    opener = known.get('window-opener'),
    curators = known.get('curator-switch'),
    intake = known.get('intake')
  if (
    armed.has(root) ||
    control === undefined ||
    opener === undefined ||
    curators === undefined ||
    intake === undefined ||
    AERO_AUTHORITY_FILES.some((name) => !known.has(name))
  ) {
    return
  }
  try {
    if (isEmptyProposal(control, opener, curators, intake)) {
      armed.add(root)
    }
  } catch {
    // A damaged file is reported by whoever reads it; it never arms anything.
  }
}

/** Unattended work is allowed in this app session: the owner resumed it, or there was nothing saved. */
export async function isAeroAuthorityArmed(root: string): Promise<boolean> {
  await load(root)
  return armed.has(root)
}

/** Only the owner's click in the main window reaches this, through `armAeroAutonomy`. */
export async function armAeroAuthorityMemory(root: string): Promise<void> {
  const known = await load(root)
  const unreadable = AERO_AUTHORITY_FILES.filter((name) => !known.has(name))
  if (unreadable.length > 0) {
    throw new Error(`The Aero permission file ${unreadable[0]}.json cannot be read`)
  }
  armed.add(root)
}

/** The texts a run is checked against; the guard puts them back on disk. */
export async function loadedAeroAuthority(
  root: string
): Promise<ReadonlyMap<AeroAuthorityFile, string | null>> {
  return load(root)
}
