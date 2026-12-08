import { resolve } from 'node:path'
import {
  isDescendantOrEqual,
  isDescendantOrEqualAsync,
  normalizeExistingPath
} from '../../../filesystem/local-file-io/filesystem-path-containment'

export function resolveRegisteredRootPath(pathValue: string): string {
  if (
    process.platform !== 'win32' &&
    pathValue.length > 1 &&
    pathValue.charCodeAt(0) === 47 &&
    pathValue.charCodeAt(pathValue.length - 1) !== 47 &&
    !pathValue.includes('//') &&
    !pathValue.includes('/.')
  ) {
    return pathValue
  }
  return resolve(pathValue)
}

export function hasDirtyRegisteredOwner(owners: Iterable<{ dirty: boolean }>): boolean {
  for (const owner of owners) {
    if (owner.dirty) {
      return true
    }
  }
  return false
}

export function hasRegisteredWorktreeRoot(targetPath: string, roots: Iterable<string>): boolean {
  for (const root of roots) {
    if (isDescendantOrEqual(targetPath, root)) {
      return true
    }
  }
  return false
}

export async function findRegisteredWorktreeRootAsync(
  targetPath: string,
  roots: Iterable<string>
): Promise<string | null> {
  let bestRoot: string | null = null
  for (const root of roots) {
    if (
      (!bestRoot || root.length > bestRoot.length) &&
      (await isDescendantOrEqualAsync(targetPath, root))
    ) {
      bestRoot = root
    }
  }
  return bestRoot
}

export async function findCanonicalRegisteredWorktreeRoot(
  targetPath: string,
  sourcePath: string,
  roots: Iterable<string>
): Promise<{ textualRoot: string; canonicalRoot: string } | null> {
  const textualRoot = await findRegisteredWorktreeRootAsync(sourcePath, roots)
  if (!textualRoot) {
    return null
  }
  const canonicalRoot = await normalizeExistingPath(textualRoot)
  return (await isDescendantOrEqualAsync(targetPath, canonicalRoot))
    ? { textualRoot, canonicalRoot }
    : null
}
