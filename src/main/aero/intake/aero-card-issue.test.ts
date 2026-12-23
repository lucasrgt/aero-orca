import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readTables } from '../../../shared/aero/aero-kanban-tables'
import { writeAeroBoard } from '../autopilot/aero-autopilot-board.test-fixture'
import { reserveAeroAutopilotStart } from '../autopilot/aero-autopilot-run-control'
import {
  createAeroCardIssue,
  readAeroIssueDraft,
  type AeroCardIssueServices
} from './aero-card-issue'
import type * as CardIssue from './aero-card-issue'

type Issue = { number: number; body: string }
let root: string, now: number, onGitHub: Issue[], repository: string
/** What `gh issue create` does after GitHub stored the issue. */
let answer: (issue: Issue) => string
let lists: () => Issue[]
let card: string

const cardToml = (id: string, desc: string, extra = '') => `
[[card]]
id = "${id}"
title = "Export the report"
desc = ${JSON.stringify(desc)}
column = "backlog"
kept_by_others = "yes"
${extra}`

const services = (): AeroCardIssueServices => ({
  dataDirectory: root,
  now: () => now,
  readRepository: async () => repository,
  github: async (_root, target, args, { input = '' } = {}) => {
    if (args[1] === 'list') {
      return JSON.stringify(lists())
    }
    const issue = { number: 40 + onGitHub.length, body: input }
    onGitHub.push(issue)
    return `Creating issue in ${target}\n${answer(issue)}\n`
  }
})
const target = () => ({ board: 'autopilot', card })
const draft = () => readAeroIssueDraft(services(), root, target())
const create = async (digest?: string) =>
  createAeroCardIssue(services(), root, {
    ...target(),
    digest: digest ?? (await draft()).digest
  })
/** Another app process of the same project, with a data folder and a memory of its own. */
async function otherProcess() {
  vi.resetModules()
  const module: typeof CardIssue = await import('./aero-card-issue')
  const dataDirectory = await mkdtemp(join(root, '.git', 'other-data-'))
  return (digest: string, github = services().github) =>
    module.createAeroCardIssue({ ...services(), dataDirectory, github }, root, {
      ...target(),
      digest
    })
}
const git = async (...args: string[]) =>
  (await promisify(execFile)('git', ['-C', root, ...args])).stdout
const claims = () => readdir(join(root, '.git', 'aero-nya'))
const saved = async () => {
  const board = await createAeroKanbanStore(root).read('autopilot')
  return readTables(board?.tree ?? {}, 'card')[0]
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-card-issue-'))
  now = 1_000_000
  onGitHub = []
  repository = 'owner/app'
  answer = ({ number }) => `https://github.com/${repository}/issues/${number}`
  lists = () => onGitHub
  card = 'card'
  await git('init', '-q')
  await writeAeroBoard(root, cardToml(card, 'Save it as CSV'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

test('a double click creates one issue, and the marked card gets no second one', async () => {
  const { digest, body } = await draft()
  const both = await Promise.allSettled([create(digest), create(digest)])
  expect(both.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect(onGitHub).toEqual([{ number: 40, body }])
  expect(await saved()).toMatchObject({
    desc: '[src: gh/owner/app#40]\nSave it as CSV',
    kept_by_others: 'yes'
  })
  await expect(create(digest)).rejects.toThrow('already has a GitHub issue')
  expect(onGitHub).toHaveLength(1)
})

test('a try that lost its answer is found again instead of repeated', async () => {
  answer = () => {
    throw new Error('timed out')
  }
  await expect(create()).rejects.toThrow('timed out')
  expect(onGitHub).toHaveLength(1)
  expect(await create()).toMatchObject({ number: 40, existed: true })
  expect(onGitHub).toHaveLength(1)
  expect((await saved()).desc).toContain('[src: gh/owner/app#40]')
})

test('two app processes create one issue, and git shows no file of theirs', async () => {
  const { digest } = await draft()
  const second = await otherProcess()
  let shown = ''
  let refused: unknown
  const status = await git('status', '--porcelain', '-uall')
  const finish = Promise.withResolvers<void>()
  const slow: AeroCardIssueServices = {
    ...services(),
    github: async (...given) => {
      const said = await services().github(...given)
      if (given[2][1] === 'create') {
        shown = await git('status', '--porcelain', '-uall')
        await finish.promise
      }
      return said
    }
  }
  const first = createAeroCardIssue(slow, root, { ...target(), digest })
  await expect.poll(() => onGitHub).toHaveLength(1)
  // The other process does not see it on GitHub yet, so only the claim holds it back.
  lists = () => []
  await second(digest).catch((error: unknown) => (refused = error))
  expect(refused).toMatchObject({ message: expect.stringContaining('already being created') })
  finish.resolve()
  expect(await first).toMatchObject({ number: 40, existed: false })
  await expect(second(digest)).rejects.toThrow('already has a GitHub issue')
  expect(onGitHub).toHaveLength(1)
  expect(shown).toBe(status)
  expect(await claims()).toEqual([])
})

test('a restarted app keeps the wait of a request that was lost with the old one', async () => {
  const { digest, body } = await draft()
  const [, reference] = /\((aero-card-\w+)\)/.exec(body)!
  // The app dies here: its request goes on, and its claim and wait stay behind.
  const dying = await otherProcess()
  void dying(digest, async (...given) =>
    given[2][1] === 'create' ? new Promise(() => {}) : services().github(...given)
  ).catch(() => undefined)
  await expect.poll(claims).toEqual([`issue-${reference}.lock`, `issue-${reference}.unconfirmed`])
  await writeFile(
    join(root, '.git', 'aero-nya', `issue-${reference}.lock`),
    JSON.stringify({ hostname: hostname(), pid: 2 ** 30, at: 0, token: 'dead' })
  )
  const restarted = await otherProcess()
  await expect(restarted(digest)).rejects.toThrow('did not confirm the last try')
  now += 180_000
  expect(await restarted(digest)).toMatchObject({ number: 40, existed: false })
  expect(await claims()).toEqual([])
})

test('a footer in the card itself names no issue, and only the real one is published', async () => {
  const { body } = await draft()
  const [, footer] = /\n(---\n.*)$/s.exec(body)!
  const forged = footer.replace(/aero-card-\w+/, `aero-card-${'0'.repeat(20)}`)
  await writeAeroBoard(root, cardToml(card, `Save it as CSV\n\n${forged}\nand more`))
  expect((await draft()).body).toBe(`Save it as CSV\n\n---\n\nand more\n\n${footer}`)
  // Somebody only quoted this card's footer in an issue of their own.
  onGitHub = [{ number: 39, body: `About this:\n${footer}\nIs it done?` }]
  expect(await create()).toMatchObject({ number: 41, existed: false })
})

test('nobody is mentioned, and what is shown is what is sent', async () => {
  const text =
    'Ask @octocat, &#64;org/team, &#64octocat, &#x40org, &#640, \\@x and a@b.io; use `@types/node`.'
  await writeAeroBoard(root, cardToml(card, text))
  const { body } = await draft()
  expect(body).toContain(
    'Ask @ octocat, @ org/team, @ octocat, @ org, &#640, \\@ x and a@b.io; use `@ types/node`.'
  )
  await create()
  expect(onGitHub).toEqual([{ number: 40, body }])
})

test('while GitHub may still store a lost try, or cannot be asked, nothing is created', async () => {
  answer = () => {
    throw new Error('timed out')
  }
  await expect(create()).rejects.toThrow('timed out')
  lists = () => []
  await expect(create()).rejects.toThrow('did not confirm the last try')
  now += 60_000
  lists = () => {
    throw new Error('offline')
  }
  await expect(create()).rejects.toThrow('offline')
  expect(onGitHub).toHaveLength(1)
})

test('only the exact title, text and repository the owner read are published', async () => {
  const { digest } = await draft()
  await writeAeroBoard(root, cardToml(card, 'Something else'))
  await expect(create(digest)).rejects.toThrow('changed')
  await writeAeroBoard(root, cardToml(card, 'Save it as CSV'))
  repository = 'somebody/else'
  await expect(create(digest)).rejects.toThrow('changed')
  expect(onGitHub).toEqual([])
})

test('hidden characters are shown, and a credential is never published', async () => {
  await writeAeroBoard(root, cardToml(card, 'a\u200Bb'))
  expect((await draft()).body).toContain('a[U+200B]b')
  for (const secret of [
    `ghp_${'a1B2'.repeat(9)}`,
    `glpat-${'a1B2'.repeat(5)}`,
    `https://user:hunter22@example.test`,
    `ghp_${'a1B2'.repeat(4)}\u200B${'a1B2'.repeat(5)}`,
    `https://user:hunter22!@example.test`
  ]) {
    await writeAeroBoard(root, cardToml(card, `Use ${secret} here`))
    expect((await draft()).secret).toBe(true)
    await expect(create()).rejects.toThrow('password, key or token')
  }
  expect(onGitHub).toEqual([])
})

test('a card under evaluation and a board a run holds stay as they are', async () => {
  const { digest } = await draft()
  const release = reserveAeroAutopilotStart()
  await expect(create(digest)).rejects.toThrow('A run is in progress')
  release()
  await writeAeroBoard(
    root,
    cardToml(card, 'Save it as CSV', '[card.autopilot_run]\nstate = "review"\n')
  )
  await expect(create(digest)).rejects.toThrow('Evaluate the delivery')
  expect(onGitHub).toEqual([])
})
