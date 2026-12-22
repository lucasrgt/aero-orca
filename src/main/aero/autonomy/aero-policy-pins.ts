import { createHash } from 'node:crypto'
import { readAeroAutopilotPolicyFile } from '../data-store/aero-data-location'

export function aeroAutonomyRepoKey(root: string): string {
  return process.platform === 'win32' ? root.toLowerCase() : root
}

/** The policy text each project had when the owner allowed it to work; null is a file that was absent. */
const pins = new Map<string, string | null>()

const digestOf = (text: string | null) =>
  createHash('sha256').update(JSON.stringify(text)).digest('hex')

/** The policy file as it is now; undefined when it cannot be read. */
export async function readAeroPolicyText(root: string): Promise<string | null | undefined> {
  const file = await readAeroAutopilotPolicyFile(root).catch(() => undefined)
  return file?.status === 'read' ? file.text : file?.status === 'missing' ? null : undefined
}

/** Pins the policy of a project the owner just allowed. An existing pin moves only by a review. */
export async function pinAeroPolicy(root: string): Promise<void> {
  const key = aeroAutonomyRepoKey(root)
  if (pins.has(key)) {
    return
  }
  const text = await readAeroPolicyText(root)
  if (text !== undefined && !pins.has(key)) {
    pins.set(key, text)
  }
}

export function setAeroPolicyPin(root: string, text: string | null): void {
  pins.set(aeroAutonomyRepoKey(root), text)
}

export type AeroPolicyChange = { before: string; after: string; digest: string }

/** What changed since the owner last accepted this project's policy, or undefined. */
export function aeroPolicyChange(root: string, text: string | null): AeroPolicyChange | undefined {
  const pinned = pins.get(aeroAutonomyRepoKey(root))
  return pinned === text
    ? undefined
    : { before: pinned ?? '', after: text ?? '', digest: digestOf(text) }
}

/** The owner read the new policy in the main window; `digest` names the text that was shown. */
export async function acceptAeroPolicy(root: string, digest: string): Promise<void> {
  const text = await readAeroPolicyText(root)
  if (text === undefined || digestOf(text) !== digest) {
    throw new Error('The project policy changed again; review it once more')
  }
  setAeroPolicyPin(root, text)
}
