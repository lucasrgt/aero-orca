import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { probeDirectory, readGuardedFile } from './aero-workspace-files'

const TEXT_EXTENSIONS = new Set(['.json', '.jsonl', '.toml', '.md'])
const MAX_FILES = 10000
export const AERO_IMPORT_MAX_BYTES = 1024 * 1024 * 1024

export type AeroImportFile = { destination: string; root: string; source: string; sha256: string }
export type AeroImportSnapshot = {
  files: AeroImportFile[]
  skipped: { path: string; reason: string }[]
  bytes: number
}

export function aeroImportHash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export async function collectAeroImportFile(
  snapshot: AeroImportSnapshot,
  root: string,
  source: string,
  destination: string
) {
  const read = await readGuardedFile(root, source)
  if (read.status !== 'read') {
    snapshot.skipped.push({
      path: destination,
      reason: read.status === 'missing' ? 'Missing source' : read.reason
    })
    return
  }
  const bytes = Buffer.byteLength(read.text)
  if (snapshot.files.length >= MAX_FILES || snapshot.bytes + bytes > AERO_IMPORT_MAX_BYTES) {
    throw new Error('Migration snapshot exceeds the 10000-file or 1 GB limit')
  }
  snapshot.bytes += bytes
  snapshot.files.push({ destination, root, source, sha256: aeroImportHash(read.text) })
}

export async function collectAeroImportDirectory(
  snapshot: AeroImportSnapshot,
  root: string,
  directory: string,
  destination: string,
  depth = 0
): Promise<void> {
  if (depth > 24) {
    throw new Error('Migration snapshot exceeds the directory depth limit')
  }
  const probe = await probeDirectory(root, directory)
  if (probe.status !== 'ok') {
    snapshot.skipped.push({
      path: destination,
      reason: probe.status === 'skipped' ? probe.reason : 'Directory is missing'
    })
    return
  }
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const source = join(directory, entry.name)
    const target = join(destination, entry.name)
    if (entry.isSymbolicLink()) {
      snapshot.skipped.push({ path: target, reason: 'Symbolic link is not followed' })
    } else if (entry.isDirectory()) {
      await collectAeroImportDirectory(snapshot, root, source, target, depth + 1)
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(extname(entry.name))) {
      await collectAeroImportFile(snapshot, root, source, target)
    } else {
      snapshot.skipped.push({ path: target, reason: 'Unsupported file type' })
    }
  }
}

export function aeroImportPathsOverlap(left: string, right: string): boolean {
  const normalize = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path)
  const inside = (base: string, target: string) => {
    const path = relative(normalize(base), normalize(target))
    return path === '' || (!path.startsWith('..') && !path.includes(':'))
  }
  return inside(left, right) || inside(right, left)
}
