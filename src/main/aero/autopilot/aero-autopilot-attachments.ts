import { createHash } from 'node:crypto'
import { lstat, open, realpath, mkdir, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import {
  guardAeroStoreIo,
  resolveAeroDataDir,
  resolveAeroDataLocation
} from '../data-store/aero-data-location'
import type { AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'

/** Copies a card's attachments out of the data folder; a failure never names a confidential store's path. */
export async function copyAeroAutopilotAttachments(
  source: string,
  scratch: string,
  card: AeroTomlTable
) {
  return guardAeroStoreIo(await resolveAeroDataLocation(source), () =>
    copyAttachments(source, scratch, card)
  )
}

async function copyAttachments(source: string, scratch: string, card: AeroTomlTable) {
  const target = join(scratch, 'attachments')
  await mkdir(target, { mode: 0o700 })
  const inputs: {
    name: string
    path: string
    kind: string
    note: string
    sha256: string
    bytes: number
  }[] = []
  for await (const { file, fileName, bytes } of readAttachments(source, card)) {
    const path = join(target, `${inputs.length}-${fileName}`)
    await writeFile(path, bytes, { flag: 'wx', mode: 0o400 })
    inputs.push({
      name: readString(file, 'name'),
      path,
      kind: readString(file, 'kind'),
      note: readString(file, 'note'),
      sha256: sha256(bytes),
      bytes: bytes.length
    })
  }
  return inputs
}

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

/** One digest for the contents of a card's attachments, in order; '' for a card without any. */
export function aeroAttachmentsDigest(hashes: readonly string[]): string {
  return hashes.length === 0 ? '' : sha256(JSON.stringify(hashes))
}

/** The contents the owner is about to approve. A file that cannot be read has no hash, so it never matches a real one. */
export async function hashAeroAutopilotAttachments(
  source: string,
  card: AeroTomlTable
): Promise<string[]> {
  const hashes: string[] = []
  if (readTables(card, 'attachments').length === 0) {
    return hashes
  }
  try {
    for await (const { bytes } of readAttachments(source, card)) {
      hashes.push(sha256(bytes))
    }
  } catch {
    hashes.push('unreadable')
  }
  return hashes
}

async function* readAttachments(source: string, card: AeroTomlTable) {
  const files = readTables(card, 'attachments')
  if (files.length > 32) {
    throw new Error('Autopilot accepts at most 32 attachments per run')
  }
  const data = await realpath(await resolveAeroDataDir(source))
  let total = 0
  for (const file of files) {
    const given = readString(file, 'path')
    const candidate = resolve(data, given)
    const actual = await realpath(candidate)
    const inside = relative(data, actual)
    const info = await lstat(candidate)
    total += info.size
    if (
      !inside ||
      inside.startsWith('..') ||
      isAbsolute(inside) ||
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.size > 16 * 1024 * 1024 ||
      total > 64 * 1024 * 1024
    ) {
      throw new Error(
        'Autopilot attachments must be regular in-project files, at most 16 MB each and 64 MB together'
      )
    }
    const handle = await open(candidate, 'r')
    let bytes: Buffer
    try {
      const opened = await handle.stat()
      if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) {
        throw new Error('An Autopilot attachment changed while opening it')
      }
      const buffer = Buffer.alloc(info.size + 1)
      let length = 0
      while (length < buffer.length) {
        const read = await handle.read(buffer, length, buffer.length - length, length)
        if (!read.bytesRead) {
          break
        }
        length += read.bytesRead
      }
      if (length !== info.size) {
        throw new Error('An Autopilot attachment changed while reading it')
      }
      bytes = buffer.subarray(0, length)
    } finally {
      await handle.close()
    }
    yield { file, fileName: basename(actual), bytes }
  }
}
