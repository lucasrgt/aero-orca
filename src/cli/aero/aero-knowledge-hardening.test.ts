import { spawnSync } from 'node:child_process'
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile
} from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeOtherAeroItemFiles, writeAeroItemFile } from './aero-item-file-writer'
import { aeroKnowledgeRevision } from './aero-knowledge-corpus'
import { withAeroKnowledgeLock } from './aero-knowledge-lock'
import { createAeroKnowledgeTools, type AeroKnowledgeTools } from './aero-knowledge-tools'

let root: string
let tools: AeroKnowledgeTools

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-hardening-'))
  await mkdir(join(root, '.aerofortress', 'items'), { recursive: true })
  tools = createAeroKnowledgeTools(root)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const note = {
  slug: 'arch',
  type: 'decision',
  title: 'Use grass green for the CTA',
  body: 'The call to action is grass green.',
  tags: ['ui'],
  provenance: 'dito',
  evidence: 'user chat',
  decay: 'seasonal'
}

const baseFields = {
  slug: 'arch',
  type: 'fact',
  title: 'Hand written',
  tags: '',
  provenance: 'dito',
  evidence: '',
  decay: 'stable',
  created: '2026-11-01T00:00:00+00:00',
  updated: '2026-11-01T00:00:00+00:00',
  validated: '2026-11-01T00:00:00+00:00',
  links: ''
}

/** Recorded in a lock, never compared: only the file's mtime ages it. */
const LOCKED_AT = 1_790_000_000_000

const itemsDirectory = () => join(root, '.aerofortress', 'items')
const lockFile = () => join(root, '.aerofortress', '.knowledge.lock')
const breakLockFile = () => join(root, '.aerofortress', '.knowledge.lock.break')

const writeLock = (content: Record<string, unknown>) =>
  writeFile(lockFile(), JSON.stringify(content))

/** Moves a file's mtime into the past, as if it had been sitting there. */
async function ageFile(file: string, ms: number): Promise<void> {
  // ast-grep-ignore: test-no-wall-clock -- the lock compares the file's mtime with the real clock
  const then = new Date(Date.now() - ms)
  await utimes(file, then, then)
}

async function storeNote(extra: Record<string, unknown> = {}): Promise<string> {
  const reply = JSON.parse(await tools.call('store', { ...note, ...extra })) as { id: string }
  return reply.id
}

async function listItemFiles(): Promise<string[]> {
  const entries = await readdir(itemsDirectory(), { recursive: true })
  return entries.filter((entry) => entry.endsWith('.md')).map((entry) => entry.split(sep).join('/'))
}

/** Writes an item file by hand, the way an editor or another tool would leave it. */
async function placeItem(
  folder: string,
  fileName: string,
  fields: Record<string, string>
): Promise<string> {
  const directory = join(itemsDirectory(), folder)
  await mkdir(directory, { recursive: true })
  const file = join(directory, fileName)
  const header = Object.entries({ ...baseFields, ...fields }).map(
    ([key, value]) => `${key}: ${value}`
  )
  await writeFile(file, ['---', ...header, '---', '', 'hand written body', ''].join('\n'))
  return file
}

describe('case-insensitive filesystems', () => {
  it('keeps the item when its cell folder differs only by case and the title is unchanged', async () => {
    const id = await storeNote()
    await rename(join(itemsDirectory(), 'arch'), join(itemsDirectory(), 'Arch'))

    const reply = JSON.parse(await tools.call('store', { ...note, id })) as { ok: boolean }
    expect(reply.ok).toBe(true)
    const read = JSON.parse(await tools.call('read', { id })) as { title: string }
    expect(read.title).toBe(note.title)
    expect(await listItemFiles()).toHaveLength(1)
  })
})

describe('path traversal', () => {
  it('refuses an on-disk id that would write outside items/, and writes nothing', async () => {
    await placeItem('geral', 'evil.md', { id: '../../..-pwn' })
    const before = await readdir(root, { recursive: true })
    await expect(tools.call('store', { ...note, id: '../../..-pwn' })).rejects.toThrow(
      /not a valid id/
    )
    expect(await readdir(root, { recursive: true })).toEqual(before)
    const neighbours = await readdir(dirname(root))
    expect(neighbours.filter((name) => name.includes('pwn'))).toEqual([])
  })

  it('rejects a file name that is not one plain name', async () => {
    for (const name of ['../x.md', 'a/b.md', 'a\\b.md', 'x\0.md', '.', '..', '']) {
      await expect(writeAeroItemFile(root, ['geral'], name, 'text', 'create')).rejects.toThrow(
        /plain file name/
      )
    }
  })
})

describe('harmless file names', () => {
  it('accepts a name that merely contains two dots', async () => {
    const written = await writeAeroItemFile(root, ['geral'], 'a..b.md', 'text', 'create')
    expect(await readFile(written, 'utf8')).toBe('text')
  })
})

describe('same-file guard', () => {
  it('never removes the kept file through a hard link to it', async () => {
    const keep = await placeItem('arch', 'kept.md', { id: '33333333-aaaa-bbbb-cccc-dddddddddddd' })
    const alias = join(itemsDirectory(), 'arch', 'alias.md')
    await link(keep, alias)

    const warnings = await removeOtherAeroItemFiles(root, [alias], keep)

    expect(await readFile(keep, 'utf8')).toContain('hand written body')
    expect(await readFile(alias, 'utf8')).toContain('hand written body')
    expect(warnings.join(' ')).toMatch(/same file/)
  })

  it('removes a distinct old copy and skips everything when the kept file is missing', async () => {
    const keep = await placeItem('arch', 'kept.md', { id: '44444444-aaaa-bbbb-cccc-dddddddddddd' })
    const old = await placeItem('geral', 'old.md', { id: '44444444-aaaa-bbbb-cccc-dddddddddddd' })
    const missing = join(itemsDirectory(), 'arch', 'gone.md')

    const skipped = await removeOtherAeroItemFiles(root, [old], missing)
    expect(skipped.join(' ')).toMatch(/could not examine/)
    expect(await readFile(old, 'utf8')).toContain('hand written body')

    expect(await removeOtherAeroItemFiles(root, [old], keep)).toEqual([])
    await expect(readFile(old, 'utf8')).rejects.toThrow()
  })
})

describe('duplicate ids', () => {
  const id = '11111111-aaaa-bbbb-cccc-dddddddddddd'

  it('shows two equal copies once, and an update leaves exactly one', async () => {
    await placeItem('arch', '11111111-hand.md', { id })
    await placeItem('geral', '11111111-hand.md', { id })
    expect(JSON.parse(await tools.call('query', { q: 'hand' }))).toMatchObject([{ id }])

    await tools.call('store', { ...note, id })
    expect(await listItemFiles()).toHaveLength(1)
  })

  it('refuses to save or delete one of two files that hold different text', async () => {
    const files = [
      await placeItem('arch', '11111111-hand.md', { id }),
      await placeItem('geral', '11111111-hand.md', { id, title: 'Something else' })
    ]
    const read = () => Promise.all(files.map((file) => readFile(file, 'utf8')))
    const before = await read()
    const revision = aeroKnowledgeRevision(await tools.owner.corpus(), id) ?? ''

    await expect(tools.call('store', { ...note, id })).rejects.toThrow(/different text/)
    await expect(tools.owner.update(id, note, revision)).rejects.toThrow(/different text/)
    await expect(tools.owner.remove(id, revision)).rejects.toThrow(/different text/)
    expect(await read()).toEqual(before)
  })
})

describe('file names shared by notes', () => {
  it('never replaces another note whose id starts the same when a title or cell changes', async () => {
    const first = await placeItem('arch', 'billing--retry-rule.md', {
      id: 'billing-1',
      title: 'Retry rule'
    })
    await placeItem('arch', 'billing--other.md', { id: 'billing-2', title: 'Other' })
    const before = await readFile(first, 'utf8')

    await tools.call('store', { ...note, id: 'billing-2', title: 'Retry rule', body: 'Second.' })
    await tools.call('store', { ...note, id: 'billing-2', title: 'Retry rule', body: 'Third.' })
    await tools.owner.create('billing-3', { ...note, title: 'Retry rule' })

    expect(await readFile(first, 'utf8')).toBe(before)
    expect((await listItemFiles()).sort()).toEqual([
      'arch/billing--retry-rule-2.md',
      'arch/billing--retry-rule-3.md',
      'arch/billing--retry-rule.md'
    ])
    expect(
      await readFile(join(itemsDirectory(), 'arch', 'billing--retry-rule-2.md'), 'utf8')
    ).toMatch(/id: billing-2[^]*Third\./)
  })
})

describe('text that is not UTF-8', () => {
  it('is never written back with its accents replaced', async () => {
    const file = await placeItem('arch', 'ansi.md', { id: 'ansi-note' })
    const bytes = Buffer.from(`${await readFile(file, 'utf8')}cobran\u00e7a\n`, 'latin1')
    await writeFile(file, bytes)
    await expect(tools.call('validate', { id: 'ansi-note' })).rejects.toThrow(/not UTF-8/)
    await expect(tools.call('store', { ...note, id: 'ansi-note' })).rejects.toThrow(/not UTF-8/)
    expect((await readFile(file)).equals(bytes)).toBe(true)
  })
})

describe('Aero-compatible values', () => {
  it('keeps an unknown type through validate and link, normalizing only on store', async () => {
    const id = '22222222-aaaa-bbbb-cccc-dddddddddddd'
    const file = await placeItem('arch', '22222222-custom.md', { id, type: 'custom' })
    await tools.call('validate', { id })
    expect(await readFile(file, 'utf8')).toContain('\ntype: custom\n')
    await tools.call('link', { from: id, to: 'elsewhere', kind: 'references' })
    expect(await readFile(file, 'utf8')).toContain('\ntype: custom\n')
    const read = JSON.parse(await tools.call('read', { id })) as { type: string }
    expect(read.type).toBe('fact')

    await tools.call('store', { ...note, id, type: 'custom' })
    const [stored] = await listItemFiles()
    expect(await readFile(join(itemsDirectory(), stored), 'utf8')).toContain('\ntype: fact\n')
  })

  it('accepts a provenance, decay and link kind outside the vocabulary', async () => {
    const id = await storeNote({ provenance: 'palpite', decay: 'eternal' })
    await tools.call('link', { from: id, to: 'x', kind: 'inspired_by' })
    const [file] = await listItemFiles()
    const text = await readFile(join(itemsDirectory(), file), 'utf8')
    expect(text).toContain('\nprovenance: palpite\n')
    expect(text).toContain('\ndecay: eternal\n')
    expect(text).toContain('\nlinks: inspired_by:x\n')
  })

  it('still refuses an empty title and a link target with a comma or line break', async () => {
    const id = await storeNote()
    await expect(storeNote({ title: '   ' })).rejects.toThrow('title must not be empty')
    await expect(tools.call('link', { from: id, to: 'a,b', kind: 'references' })).rejects.toThrow(
      'to must be an item id'
    )
    await expect(tools.call('link', { from: id, to: 'a\nb', kind: 'references' })).rejects.toThrow(
      'to must be an item id'
    )
  })
})

describe('cross-process lock', () => {
  it('keeps every edge of concurrent links issued through independent stores', async () => {
    const from = await storeNote()
    const other = createAeroKnowledgeTools(root)
    await Promise.all([
      tools.call('link', { from, to: 'first', kind: 'references' }),
      other.call('link', { from, to: 'second', kind: 'references' }),
      tools.call('link', { from, to: 'third', kind: 'depends_on' }),
      other.call('link', { from, to: 'fourth', kind: 'depends_on' })
    ])
    const [file] = await listItemFiles()
    const text = await readFile(join(itemsDirectory(), file), 'utf8')
    for (const target of ['first', 'second', 'third', 'fourth']) {
      expect(text).toContain(`:${target}`)
    }
    await expect(stat(lockFile())).rejects.toThrow()
  })

  it('breaks a lock whose same-host process is dead at once', async () => {
    const id = await storeNote()
    const dead = spawnSync(process.execPath, ['-e', ''])
    await writeLock({ hostname: hostname(), pid: dead.pid, at: LOCKED_AT, token: 'dead' })
    await tools.call('validate', { id })
    await expect(stat(lockFile())).rejects.toThrow()
  })

  it('never breaks a live same-host holder before the long limit', async () => {
    const id = await storeNote()
    const impatient = createAeroKnowledgeTools(root, { timeoutMs: 300 })
    const lock = { hostname: hostname(), pid: process.pid, at: LOCKED_AT, token: 'live' }
    await writeLock(lock)

    await expect(impatient.call('store', { ...note, id })).rejects.toThrow(/locked/)
    expect(JSON.parse(await readFile(lockFile(), 'utf8'))).toEqual(lock)

    // Even a live holder is given up on once it outlives the limit (two minutes).
    await ageFile(lockFile(), 10 * 60_000)
    await tools.call('validate', { id })
    await expect(stat(lockFile())).rejects.toThrow()
  })

  it('judges a lock from another host by the file mtime alone', async () => {
    const id = await storeNote()
    const impatient = createAeroKnowledgeTools(root, { timeoutMs: 300 })
    // The holder's own clock (at) is ancient and its pid is dead here: neither may matter.
    const foreign = { hostname: 'some-other-machine', pid: 2 ** 22 + 7, at: 1, token: 'far' }
    await writeLock(foreign)

    await expect(impatient.call('store', { ...note, id })).rejects.toThrow(/locked/)
    expect(JSON.parse(await readFile(lockFile(), 'utf8'))).toEqual(foreign)

    await ageFile(lockFile(), 10 * 60_000)
    await tools.call('validate', { id })
    await expect(stat(lockFile())).rejects.toThrow()
  })

  it('breaks an unreadable lock only after it has aged', async () => {
    const id = await storeNote()
    const impatient = createAeroKnowledgeTools(root, { timeoutMs: 300 })
    await writeFile(lockFile(), '')
    await expect(impatient.call('store', { ...note, id })).rejects.toThrow(/locked/)
    await ageFile(lockFile(), 60_000)
    await tools.call('validate', { id })
    await expect(stat(lockFile())).rejects.toThrow()
  })

  it('does not break a stale lock while another breaker holds the break lock', async () => {
    const dead = spawnSync(process.execPath, ['-e', ''])
    const stale = { hostname: hostname(), pid: dead.pid, at: LOCKED_AT, token: 'stale' }
    await writeLock(stale)
    const breaker = { hostname: hostname(), pid: process.pid, at: LOCKED_AT, token: 'breaker' }
    await writeFile(breakLockFile(), JSON.stringify(breaker))

    await expect(
      withAeroKnowledgeLock(root, async () => 'ran', { timeoutMs: 300 })
    ).rejects.toThrow(/locked/)
    expect(JSON.parse(await readFile(lockFile(), 'utf8'))).toEqual(stale)
    expect(JSON.parse(await readFile(breakLockFile(), 'utf8'))).toEqual(breaker)

    // A crashed breaker's lock expires, and the stale lock is then broken.
    await ageFile(breakLockFile(), 60_000)
    expect(await withAeroKnowledgeLock(root, async () => 'ran', { timeoutMs: 2000 })).toBe('ran')
    await expect(stat(lockFile())).rejects.toThrow()
    await expect(stat(breakLockFile())).rejects.toThrow()
  })

  it('never lets two breakers of one stale lock hold it together', async () => {
    const dead = spawnSync(process.execPath, ['-e', ''])
    await writeLock({ hostname: hostname(), pid: dead.pid, at: LOCKED_AT, token: 'stale' })
    let inside = 0
    let overlap = 0
    const contender = () =>
      withAeroKnowledgeLock(
        root,
        async () => {
          inside += 1
          overlap = Math.max(overlap, inside)
          // ast-grep-ignore: test-no-real-time-wait -- holds the file lock while the others poll it
          await new Promise((resolve) => setTimeout(resolve, 40))
          inside -= 1
        },
        { timeoutMs: 4000 }
      )
    await Promise.all([contender(), contender(), contender(), contender()])
    expect(overlap).toBe(1)
    await expect(stat(lockFile())).rejects.toThrow()
    await expect(stat(breakLockFile())).rejects.toThrow()
  })

  it('never lists the lock file as an item', async () => {
    const id = await storeNote()
    await writeLock({ hostname: hostname(), pid: process.pid, at: LOCKED_AT, token: 'x' })
    const hits = JSON.parse(await tools.call('query', { q: 'grass' })) as { id: string }[]
    expect(hits.map((hit) => hit.id)).toEqual([id])
  })
})
