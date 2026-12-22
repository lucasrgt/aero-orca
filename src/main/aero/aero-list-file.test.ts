import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readAeroListFile } from './aero-list-file'

let root: string
let path: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-list-'))
  path = join(root, 'list.json')
})
afterEach(() => rm(root, { recursive: true, force: true }))

const read = () => readAeroListFile(path, (entry) => (typeof entry === 'string' ? entry : null))

it('takes only a missing file as empty, and keeps a copy of what it cannot read', async () => {
  expect(await read()).toEqual([])
  expect(await readdir(root)).toEqual([])

  for (const [index, raw] of ['["kept", 7]', '["cut off'].entries()) {
    await rm(root, { recursive: true, force: true })
    await mkdir(root)
    await writeFile(path, raw)
    expect(await read()).toEqual(index === 0 ? ['kept'] : [])
    const aside = (await readdir(root)).find((name) => name.includes('.corrupt-'))
    expect(await readFile(join(root, aside!), 'utf8')).toBe(raw)
  }

  await rm(path)
  await mkdir(path)
  await expect(read()).rejects.toThrow()
})
