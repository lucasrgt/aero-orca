import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readTables } from '../../../shared/aero/aero-kanban-tables'
import { writeAeroBoard } from '../autopilot/aero-autopilot-board.test-fixture'
import { reserveAeroAutopilotStart } from '../autopilot/aero-autopilot-run-control'
import {
  createAeroCardIssue,
  readAeroIssueDraft,
  type AeroCardIssueServices
} from './aero-card-issue'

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
const saved = async () => {
  const board = await createAeroKanbanStore(root).read('autopilot')
  return readTables(board?.tree ?? {}, 'card')[0]
}

let nextCard = 0
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-card-issue-'))
  now = 1_000_000
  onGitHub = []
  repository = 'owner/app'
  answer = ({ number }) => `https://github.com/${repository}/issues/${number}`
  lists = () => onGitHub
  // The process remembers unconfirmed tries by card.
  card = `card-${nextCard++}`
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

test('while GitHub may still store a lost try, or cannot be asked, nothing is created', async () => {
  answer = () => {
    throw new Error('timed out')
  }
  await expect(create()).rejects.toThrow('timed out')
  lists = () => []
  await expect(create()).rejects.toThrow('wait a minute')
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
    `https://user:hunter22@example.test`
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
