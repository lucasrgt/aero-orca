import { build } from 'esbuild'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  readAeroSpendSnapshot,
  reserveAeroSpend,
  resetAeroSpend,
  setAeroSpendCaps,
  settleAeroSpend,
  withAeroSpend
} from './aero-spend-ledger'

let profile: string
beforeEach(async () => {
  profile = await realpath(await mkdtemp(join(tmpdir(), 'aero-spend-')))
})
afterEach(() => rm(profile, { recursive: true, force: true }))

const card = (key: string, maxUsd: number) => ({ surface: 'agent' as const, key, maxUsd })

it('never reserves past the daily cap when several processes start runs at once', async () => {
  await setAeroSpendCaps(profile, { daily: 2, loop: null, agent: null })
  const script = join(profile, 'start-runs.cjs')
  await build({
    stdin: {
      contents: `
        import { join } from 'node:path'
        import { armAeroAuthorityMemory } from './aero-authority-memory'
        import { reserveAeroSpend } from './aero-spend-ledger'
        async function main() {
          await armAeroAuthorityMemory(join(process.argv[2], 'aero-autonomy'))
          for (let run = 0; run < 3; run += 1) {
            const target = { surface: 'agent', key: process.pid + '-' + run, maxUsd: 0.3 } as const
            await reserveAeroSpend(process.argv[2], target).catch((error: Error) => {
              if (!error.message.includes('dollar budget')) throw error
            })
          }
        }
        main().catch((error) => { console.error(error); process.exit(1) })
      `,
      resolveDir: resolve('src/main/aero/autonomy'),
      loader: 'ts'
    },
    outfile: script,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    logLevel: 'silent'
  })
  await Promise.all(
    Array.from({ length: 4 }, () => promisify(execFile)(process.execPath, [script, profile]))
  )
  const ledger = JSON.parse(await readFile(join(profile, 'aero-autonomy', 'spend.json'), 'utf8'))
  const held = ledger.entries.map((entry: { maxUsd: number }) => entry.maxUsd).toSorted()
  expect(held).toEqual([0.2, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3])
  // Bundles a script and starts four processes that wait on one lock.
}, 60_000)

it('counts an unreported cost at its limit and a reported one as it was', async () => {
  await setAeroSpendCaps(profile, { daily: null, loop: null, agent: 5 })
  const stopped = await reserveAeroSpend(profile, card('a', 3))
  await settleAeroSpend(profile, stopped.id, {})
  expect((await reserveAeroSpend(profile, card('a', 3))).maxUsd).toBe(2)
  await expect(reserveAeroSpend(profile, card('a', 3))).rejects.toThrow('$5.00 of $5.00')
  // Another card has its own budget.
  const other = await reserveAeroSpend(profile, card('b', 3))
  await settleAeroSpend(profile, other.id, { usd: 0.25 })
  expect((await readAeroSpendSnapshot(profile)).today).toEqual({
    recorded: 0.25,
    held: 5,
    heldRuns: 2
  })
})

it('keeps counting a run still going after a reset and midnight, until it settles', async () => {
  await setAeroSpendCaps(profile, { daily: 5, loop: null, agent: null })
  const running = await reserveAeroSpend(profile, card('a', 5))
  await resetAeroSpend(profile)
  await expect(reserveAeroSpend(profile, card('b', 1))).rejects.toThrow('$5.00 of $5.00')
  const started = Date.now()
  const midnight = new Date(started)
  midnight.setHours(24, 0, 1, 0)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(midnight.getTime())
  try {
    await expect(reserveAeroSpend(profile, card('b', 1))).rejects.toThrow('$5.00 of $5.00')
    // An app that died never settles its run; it must not hold the budget for ever.
    clock.mockReturnValue(started + 25 * 60 * 60_000)
    expect((await readAeroSpendSnapshot(profile)).today.held).toBe(0)
    clock.mockReturnValue(midnight.getTime())
    await settleAeroSpend(profile, running.id, { usd: 1 })
    expect((await reserveAeroSpend(profile, card('b', 5))).maxUsd).toBe(4)
  } finally {
    clock.mockRestore()
  }
})

it('lets a reset clear a run whose app has ended, but not one that may still run', async () => {
  await setAeroSpendCaps(profile, { daily: 5, loop: null, agent: null })
  await reserveAeroSpend(profile, card('a', 5))
  const file = join(profile, 'aero-autonomy', 'spend.json')
  const gone = Number(execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }))
  const ownedBy = async (change: object) => {
    const ledger = JSON.parse(await readFile(file, 'utf8'))
    Object.assign(ledger.entries[0].owner, { pid: gone, ...change })
    await writeFile(file, JSON.stringify(ledger))
  }

  await ownedBy({ host: 'another-computer' })
  await resetAeroSpend(profile)
  await expect(reserveAeroSpend(profile, card('b', 1))).rejects.toThrow('$5.00 of $5.00')

  await ownedBy({ host: hostname() })
  // ast-grep-ignore: test-no-real-time-wait -- the ledger stamps the reset with the real clock, one tick after the run
  await setTimeout(5)
  await resetAeroSpend(profile)
  expect((await reserveAeroSpend(profile, card('b', 5))).maxUsd).toBe(5)
})

it('gives the reservation back only when the agent never launched', async () => {
  const failing = (launch: boolean) =>
    withAeroSpend(profile, card('a', 2), async (spend) => {
      if (launch) {
        spend.started()
      }
      throw new Error('failed')
    })
  await expect(failing(false)).rejects.toThrow('failed')
  expect((await readAeroSpendSnapshot(profile)).today.held).toBe(0)
  await expect(failing(true)).rejects.toThrow('failed')
  expect((await readAeroSpendSnapshot(profile)).today.held).toBe(2)
})

it('refuses to spend on an unreadable ledger until a reset sets it aside', async () => {
  await setAeroSpendCaps(profile, { daily: 1, loop: null, agent: null })
  const file = join(profile, 'aero-autonomy', 'spend.json')
  await writeFile(file, '{"version":1,"entries":[{')
  await expect(reserveAeroSpend(profile, card('a', 1))).rejects.toThrow('unreadable')
  expect(await readFile(file, 'utf8')).toBe('{"version":1,"entries":[{')
  await resetAeroSpend(profile)
  expect((await reserveAeroSpend(profile, card('a', 1))).maxUsd).toBe(1)
  // Deleting it must not give the spent budget back either.
  await rm(file)
  await expect(reserveAeroSpend(profile, card('a', 1))).rejects.toThrow('missing')
  await setAeroSpendCaps(profile, { daily: 2, loop: null, agent: null })
  await expect(reserveAeroSpend(profile, card('a', 1))).rejects.toThrow('missing')
  await resetAeroSpend(profile)
  expect((await reserveAeroSpend(profile, card('a', 1))).maxUsd).toBe(1)
  const kept = (await readdir(join(profile, 'aero-autonomy'))).filter((name) =>
    name.startsWith('spend-unreadable-')
  )
  expect(kept).toHaveLength(1)
})
