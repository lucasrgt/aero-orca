import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  aeroAutonomyRepoKey,
  mutateAeroAutonomyControl,
  readAeroAutonomyControl
} from './aero-autonomy-store'

test('concurrent decisions are all retained and a damaged control file is never overwritten', async () => {
  const data = await mkdtemp(join(tmpdir(), 'aero-autonomy-store-'))
  const repo = join(data, 'Project')
  try {
    await Promise.all([
      mutateAeroAutonomyControl(data, repo, { action: 'grant', level: 'pr', note: 'one' }),
      mutateAeroAutonomyControl(data, repo, { action: 'budget', pct: 40, note: 'two' }),
      mutateAeroAutonomyControl(data, repo, { action: 'stop', engaged: true, note: 'three' })
    ])
    const state = await readAeroAutonomyControl(data)
    expect(state.grants[aeroAutonomyRepoKey(repo)]).toBe('pr')
    expect(state.budget.weeklyPct).toBe(40)
    expect(state.stop.engaged).toBe(true)
    expect(state.history.map((entry) => entry.note).sort()).toEqual(['one', 'three', 'two'])
    await expect(
      mutateAeroAutonomyControl(data, repo, {
        action: 'temporary',
        cap: { pct: 90, until: Date.UTC(2020, 0, 1) },
        note: ''
      })
    ).rejects.toThrow('end in the future')
    const fresh = async (name: string, text: string) => {
      const directory = join(data, name)
      await mkdir(join(directory, 'aero-autonomy'), { recursive: true })
      await writeFile(join(directory, 'aero-autonomy', 'control.json'), text)
      return directory
    }
    const long = await readAeroAutonomyControl(data)
    long.history = Array.from({ length: 600 }, (_, index) => ({
      ...long.history[0],
      id: randomUUID(),
      note: `${index}`.padEnd(4000, '.')
    }))
    const big = await fresh('big', JSON.stringify(long))
    await mutateAeroAutonomyControl(big, repo, { action: 'stop', engaged: false, note: 'last' })
    const kept = (await readAeroAutonomyControl(big)).history
    const archives = (await readdir(join(big, 'aero-autonomy'))).filter((name) =>
      name.startsWith('history-')
    )
    expect(archives).toHaveLength(1)
    const archived: unknown[] = JSON.parse(
      await readFile(join(big, 'aero-autonomy', archives[0]), 'utf8')
    )
    expect(kept.at(-1)?.note).toBe('last')
    expect(kept.length + archived.length).toBe(601)
    const damaged = await fresh('damaged', '{"version":1}')
    const file = join(damaged, 'aero-autonomy', 'control.json')
    await expect(readAeroAutonomyControl(damaged)).rejects.toThrow('invalid')
    await expect(
      mutateAeroAutonomyControl(damaged, repo, { action: 'stop', engaged: false, note: '' })
    ).rejects.toThrow('invalid')
    expect(await readFile(file, 'utf8')).toBe('{"version":1}')
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})
