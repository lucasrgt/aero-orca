import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  appendAeroDecision,
  readAeroDecisionLog,
  recordAeroDecision,
  reopenAeroDecision,
  settleAeroDecision
} from './aero-decision-log'
import { readAeroAutonomyControl } from './aero-autonomy-store'
import { setAeroAutonomyEmergencyStop } from './aero-autonomy-runtime'
import { AERO_MAX_FILE_BYTES } from '../aero-workspace-files'

const record = (comment: string) => ({
  kind: 'credit' as const,
  repo: 'repo',
  ref: 'credit/1/2026-12-02',
  choice: 'deny',
  comment
})

/** A profile whose file already reads like this when the app starts. */
async function startedWith(parent: string, name: string, text: string): Promise<string> {
  const data = await mkdtemp(join(parent, 'start-'))
  await mkdir(join(data, 'aero-autonomy'))
  await writeFile(join(data, 'aero-autonomy', name), text)
  return data
}

test('decisions append and reopen under one lock; a damaged log is refused and kept; archives keep all', async () => {
  const data = await mkdtemp(join(tmpdir(), 'aero-decision-log-'))
  try {
    const entries = await Promise.all(
      ['one', 'two', 'three'].map((comment) => appendAeroDecision(data, record(comment)))
    )
    expect((await readAeroDecisionLog(data)).map((entry) => entry.comment).sort()).toEqual([
      'one',
      'three',
      'two'
    ])
    let undone = 0
    const reopened = await reopenAeroDecision(data, entries[0].id, async () => {
      undone++
    })
    expect(undone).toBe(1)
    expect(reopened.reopenedAt).toBeTypeOf('string')
    await expect(reopenAeroDecision(data, entries[0].id, async () => {})).rejects.toThrow(
      'already reopened'
    )
    await expect(
      reopenAeroDecision(data, entries[1].id, async () => {
        throw new Error('undo refused')
      })
    ).rejects.toThrow('undo refused')
    expect((await readAeroDecisionLog(data)).find((e) => e.id === entries[1].id)?.reopenedAt).toBe(
      undefined
    )

    const long = await readAeroDecisionLog(data)
    const many = Array.from({ length: 600 }, (_, index) => ({
      ...long[0],
      id: randomUUID(),
      comment: `${index}`.padEnd(4000, '.')
    }))
    const full = await startedWith(
      data,
      'decisions.json',
      JSON.stringify({ version: 1, entries: many })
    )
    await appendAeroDecision(full, record('last'))
    const kept = await readAeroDecisionLog(full)
    const archives = (await readdir(join(full, 'aero-autonomy'))).filter((name) =>
      /^decisions-.+\.json$/.test(name)
    )
    expect(archives).toHaveLength(1)
    const archived: { id: string }[] = JSON.parse(
      await readFile(join(full, 'aero-autonomy', archives[0]), 'utf8')
    )
    expect(kept.at(-1)?.comment).toBe('last')
    expect(new Set([...archived, ...kept].map((entry) => entry.id)).size).toBe(601)

    const damaged = await startedWith(data, 'decisions.json', '{"version":1}')
    const file = join(damaged, 'aero-autonomy', 'decisions.json')
    await expect(readAeroDecisionLog(damaged)).rejects.toThrow('invalid')
    let acted = false
    await expect(
      recordAeroDecision(damaged, async () => {
        acted = true
        return record('refused')
      })
    ).rejects.toThrow('invalid')
    expect(acted).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('{"version":1}')
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})

test('a decision that cannot be recorded is rolled back, and pending entries settle once', async () => {
  const data = await mkdtemp(join(tmpdir(), 'aero-decision-log-'))
  try {
    let rolledBack: unknown
    await expect(
      recordAeroDecision(data, async () => ({ ...record('x'), label: 'x'.repeat(5000) }), {
        undo: async (applied) => {
          rolledBack = applied.label?.length
        },
        stopRuns: () => {}
      })
    ).rejects.toThrow()
    expect(rolledBack).toBe(5000)
    expect(await readAeroDecisionLog(data)).toEqual([])
    const pending = await appendAeroDecision(data, { ...record('p'), status: 'pending' })
    const settled = await settleAeroDecision(data, pending.id, { choice: 'approve', comment: 'c' })
    expect(settled.status).toBe(undefined)
    await expect(settleAeroDecision(data, pending.id, { failed: 'late' })).rejects.toThrow(
      'not waiting'
    )
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})

test('a rollback that fails stops autonomy and every run, and says when the stop was not saved', async () => {
  const data = await mkdtemp(join(tmpdir(), 'aero-decision-log-'))
  let stops = 0
  const failing = (profile: string) =>
    recordAeroDecision(profile, async () => ({ ...record('x'), label: 'x'.repeat(5000) }), {
      undo: async () => {
        throw new Error('controls unwritable')
      },
      stopRuns: () => {
        stops += 1
      }
    })
  try {
    const saved = failing(data)
    await expect(saved).rejects.toThrow(/stopped[\s\S]*controls unwritable/)
    await expect(saved).rejects.not.toThrow('until the app restarts')
    expect((await readAeroAutonomyControl(data)).stop.engaged).toBe(true)
    expect(stops).toBe(1)

    const damaged = await startedWith(data, 'control.json', 'not json')
    await expect(failing(damaged)).rejects.toThrow(
      /stop to the controls failed too[\s\S]*until the app restarts/
    )
    expect(stops).toBe(2)
  } finally {
    setAeroAutonomyEmergencyStop(false)
    await rm(data, { recursive: true, force: true })
  }
})

test('the log archives by size, so large decisions never keep it past the read cap', async () => {
  const data = await mkdtemp(join(tmpdir(), 'aero-decision-log-'))
  try {
    const wide = (index: number) => ({
      ...record(`${index}`.padEnd(4000, '.')),
      id: randomUUID(),
      at: '2026-12-02T12:00:00.000Z',
      label: 'l'.repeat(4000),
      choice: 'c'.repeat(4000)
    })
    const many = Array.from({ length: 199 }, (_, index) => wide(index))
    const full = await startedWith(
      data,
      'decisions.json',
      JSON.stringify({ version: 1, entries: many })
    )
    const file = join(full, 'aero-autonomy', 'decisions.json')
    await appendAeroDecision(full, record('last'))
    const kept = await readAeroDecisionLog(full)
    expect(Buffer.byteLength(await readFile(file, 'utf8'))).toBeLessThan(AERO_MAX_FILE_BYTES / 2)
    const archived = (
      await Promise.all(
        (await readdir(join(full, 'aero-autonomy')))
          .filter((name) => /^decisions-.+\.json$/.test(name))
          .map(async (name) =>
            JSON.parse(await readFile(join(full, 'aero-autonomy', name), 'utf8'))
          )
      )
    ).flat()
    expect(kept.at(-1)?.comment).toBe('last')
    expect(kept.length + archived.length).toBe(200)
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})
