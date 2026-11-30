import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionIdFromFileName } from '../ai-vault/parsing/session-scanner-accumulator'

export async function indexAeroProviderTranscripts(directory: string) {
  const found = new Map<string, string[]>()
  const root = await realpath(directory).catch(() => null)
  if (!root) {
    return { available: false, found }
  }
  let entries = 0
  async function walk(path: string, depth: number): Promise<void> {
    if (depth > 12) {
      throw new Error('Provider discovery exceeds the depth limit')
    }
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (++entries > 100000) {
        throw new Error('Provider discovery exceeds the entry limit')
      }
      if (entry.isSymbolicLink()) {
        continue
      }
      const file = join(path, entry.name)
      if (entry.isDirectory()) {
        await walk(file, depth + 1)
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        const id = sessionIdFromFileName(entry.name)
        if (!id) {
          continue
        }
        const matches = found.get(id) ?? []
        if (matches.length >= 32) {
          throw new Error('Too many transcript files for one identity')
        }
        matches.push(file)
        found.set(id, matches)
      }
    }
  }
  await walk(root, 0)
  return { available: true, found }
}
