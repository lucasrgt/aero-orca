import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  aeroRadarPilotPath,
  aeroRadarPilotSlug,
  createAeroRadarPilotFolder
} from './aero-radar-pilot'

let home: string
let pilots: string
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'aero-pilots-')))
  pilots = join(home, 'radar-pilots')
})
afterEach(() => rm(home, { recursive: true, force: true }))

it('names a folder with plain words only', () => {
  expect(aeroRadarPilotSlug('Faceless Shorts for Dentists!', '3fa9c1d2e4b5')).toBe(
    'faceless-shorts-for-dentists-3fa9c1'
  )
  expect(aeroRadarPilotSlug('../../Windows', 'AB-12')).toBe('windows-ab12')
  expect(aeroRadarPilotSlug('日本', '')).toBe('pilot')
  expect(aeroRadarPilotSlug('word '.repeat(40), '123456789')).toMatch(/^[a-z-]{1,40}-123456$/)
})

it('never writes into a folder that exists or inside a repository', async () => {
  const first = await createAeroRadarPilotFolder(pilots, 'Idea', 'abc')
  const second = await createAeroRadarPilotFolder(pilots, 'Idea', 'abc')
  expect([first, second]).toEqual([
    { name: 'idea-abc', path: join(pilots, 'idea-abc') },
    { name: 'idea-abc-2', path: join(pilots, 'idea-abc-2') }
  ])
  await mkdir(join(home, '.git'))
  await expect(createAeroRadarPilotFolder(pilots, 'Idea', 'def')).rejects.toThrow('Git repository')
  expect(await readdir(pilots)).toEqual(['idea-abc', 'idea-abc-2'])
})

it('opens a pilot folder and nothing else', async () => {
  await mkdir(join(pilots, 'idea-abc'), { recursive: true })
  await mkdir(join(home, 'private'))
  await writeFile(join(pilots, 'file'), '')
  expect(await aeroRadarPilotPath(pilots, 'idea-abc')).toBe(join(pilots, 'idea-abc'))
  for (const name of ['', '.', '..', '../private', '..\\private', 'file', 'gone', home]) {
    await expect(aeroRadarPilotPath(pilots, name)).rejects.toThrow('no longer exists')
  }
})
