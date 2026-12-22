/* oxlint-disable unicorn/no-thenable -- SAFETY: `then` is the Given/When/Then field of the Kanban spec fixtures, not promise behavior. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAeroKanbanTools } from '../../cli/aero/aero-kanban-tools'
import { saveAeroKanbanSpecPanel } from './aero-kanban-mutation'
import { readAeroKanbanPanel } from './aero-kanban-panel'
import { retriageAnsweredAeroKanbanCard, triageAeroKanbanPanel } from './aero-kanban-triage'
import { aeroAutonomyRepoKey } from './autonomy/aero-autonomy-store'
import { defaultAeroAutonomyControl } from '../../shared/aero/aero-autonomy-control'

const ALLOW = async (path: string): Promise<string> => path
const savedConfig = process.env.NYA_CONFIG
let root: string
let outside: string
let boardPath: string
let cardId: string

// A judge CLI of the user's own: it records what it was asked and answers in the schema it was given.
const JUDGE_SCRIPT = `
const { readFileSync, writeFileSync } = require('node:fs')
const schema = JSON.parse(readFileSync(process.argv[2], 'utf8'))
let prompt = ''
process.stdin.on('data', (chunk) => { prompt += chunk })
process.stdin.on('end', () => {
  writeFileSync(process.argv[3], JSON.stringify({ prompt, required: schema.required }))
  process.stdout.write(JSON.stringify({
    checks: [true, false, true, true, true, true, true, true],
    spec: {
      story: 'As a user, I want the export, so that I can share it.',
      acceptance: [{ given: 'a board', when: 'I export it', then: 'a file is written' }]
    },
    assumptions: ['Write the file next to the board.'],
    questions: [{ q: 'Which format?', options: ['CSV', 'JSON'], recommended: 1 }],
    split: [],
    risk: 'medium',
    estimate_min: 40
  }))
})
`

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-triage-'))
  outside = await mkdtemp(join(tmpdir(), 'aero-triage-user-'))
  process.env.NYA_CONFIG = join(outside, 'config.toml')
  await mkdir(join(root, '.aerofortress', 'kanban'), { recursive: true })
  await createAeroKanbanTools(root).call('kanban_card_add', {
    board: 'work',
    title: 'Export the board',
    desc: 'Write the board to a file.'
  })
  cardId = (await readAeroKanbanPanel(root, ALLOW)).boards[0].cards[0].id
  boardPath = join(root, '.aerofortress', 'kanban', 'work.toml')
})

afterEach(async () => {
  if (savedConfig === undefined) {
    delete process.env.NYA_CONFIG
  } else {
    process.env.NYA_CONFIG = savedConfig
  }
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

describe('the Triage button', () => {
  it("asks the user's own judge and stores the computed verdict, the proposal and the questions", async () => {
    const script = join(outside, 'judge.cjs')
    const record = join(outside, 'asked.json')
    await writeFile(script, JUDGE_SCRIPT, 'utf8')
    await writeFile(
      process.env.NYA_CONFIG ?? '',
      `schema = 1\njudge = "custom"\ncommand = ${JSON.stringify([process.execPath, script, '{schema}', record])}\n`,
      'utf8'
    )
    await writeFile(
      join(root, '.aerofortress', 'autopilot.toml'),
      'level = "suggest"\n[checks]\ntest = "pnpm test"\n',
      'utf8'
    )

    const snapshot = await triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW)

    const asked: unknown = JSON.parse(await readFile(record, 'utf8'))
    expect(asked).toMatchObject({
      required: ['checks', 'spec', 'assumptions', 'questions', 'split', 'risk', 'estimate_min'],
      prompt: expect.stringContaining('title: Export the board')
    })
    expect(asked).toMatchObject({ prompt: expect.stringContaining('test: pnpm test') })
    expect(asked).toMatchObject({ prompt: expect.stringContaining('<OUTPUT_SCHEMA>') })
    const card = snapshot.boards[0].cards[0]
    expect(card.readiness).toMatchObject({
      verdict: 'needs-clarification',
      score: 7,
      risk: 'medium',
      estimateMin: 40,
      missingQuestions: ['Which format?'],
      stale: false
    })
    expect(card.spec).toMatchObject({
      story: 'As a user, I want the export, so that I can share it.',
      edited: false,
      assumptions: ['Write the file next to the board.']
    })
    expect(card.clarifications).toEqual([
      expect.objectContaining({ question: 'Which format?', answer: '', options: ['CSV', 'JSON'] })
    ])
    expect(await readFile(boardPath, 'utf8')).toContain('verdict = "needs-clarification"')

    // the user's own spec is card text: the verdict goes stale until the card is triaged again
    const edited = await saveAeroKanbanSpecPanel(
      {
        path: root,
        board: 'work',
        card: cardId,
        story: 'As a user, I export CSV.',
        acceptance: [{ given: 'a board', when: 'I export it', then: 'a CSV file is written' }]
      },
      ALLOW
    )
    expect(edited.boards[0].cards[0].spec).toMatchObject({
      edited: true,
      assumptions: ['Write the file next to the board.']
    })
    expect(edited.boards[0].cards[0].readiness?.stale).toBe(true)
  })

  it('needs a judge the user configured and leaves the card alone without one', async () => {
    const before = await readFile(boardPath, 'utf8')
    await expect(
      triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW)
    ).rejects.toThrow(/triage needs a judge/)
    expect(await readFile(boardPath, 'utf8')).toBe(before)
  })

  it('never stores a malformed answer', async () => {
    const before = await readFile(boardPath, 'utf8')
    await expect(
      triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW, {
        judge: async () => async () => JSON.stringify({ checks: [true, true] })
      })
    ).rejects.toThrow(/2 checks, expected 8\. The card was left unchanged/)
    await expect(
      triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW, {
        judge: async () => async () => {
          throw new Error('judge exited with code 1')
        }
      })
    ).rejects.toThrow(/no usable answer \(judge exited with code 1\)/)
    expect(await readFile(boardPath, 'utf8')).toBe(before)
  })

  it('runs one triage of a card at a time and binds the verdict to the text the judge read', async () => {
    const answer = Promise.withResolvers<string>()
    const judging = Promise.withResolvers<void>()
    const first = triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW, {
      judge: async () => () => {
        judging.resolve()
        return answer.promise
      }
    })
    await judging.promise
    await expect(
      triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW, {
        judge: async () => async () => '{}'
      })
    ).rejects.toThrow(/already running/)
    // the card changes while the judge thinks
    await createAeroKanbanTools(root).call('kanban_card_update', {
      board: 'work',
      card: cardId,
      desc: 'Write the board to a CSV file.'
    })
    answer.resolve(JSON.stringify({ checks: Array.from({ length: 8 }, () => true), risk: 'low' }))
    const snapshot = await first
    expect(snapshot.boards[0].cards[0].readiness).toMatchObject({ verdict: 'ready', stale: true })
  })

  it('refuses a project the app has not authorized', async () => {
    await expect(
      triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, async () => {
        throw new Error('Access denied')
      })
    ).rejects.toThrow('Access denied')
    await expect(
      triageAeroKanbanPanel({ path: 'relative', board: 'work', card: cardId }, ALLOW)
    ).rejects.toThrow(/absolute project path/)
  })

  it('judges an answered card again only once nothing is open, Stop is off and the project is granted', async () => {
    let asked = 0
    const control = defaultAeroAutonomyControl()
    const grants = control.grants
    const retriage = () =>
      retriageAnsweredAeroKanbanCard({ path: root, board: 'work', card: cardId }, ALLOW, {
        control: async () => control,
        judge: async () => async () => {
          asked += 1
          return JSON.stringify({ checks: Array.from({ length: 8 }, () => true), risk: 'low' })
        }
      })
    await triageAeroKanbanPanel({ path: root, board: 'work', card: cardId }, ALLOW, {
      judge: async () => async () =>
        JSON.stringify({
          checks: [true, false, true, true, true, true, true, true],
          questions: [{ q: 'Which format?', options: ['CSV', 'JSON'], recommended: 0 }],
          risk: 'low'
        })
    })
    grants[aeroAutonomyRepoKey(root)] = 'suggest'
    await expect(retriage()).resolves.toBe('open-questions')
    const id = (await readAeroKanbanPanel(root, ALLOW)).boards[0].cards[0].clarifications?.[0].id
    await createAeroKanbanTools(root).call('kanban_card_answer', {
      board: 'work',
      card: cardId,
      answers: [{ id, answer: 'CSV' }]
    })
    control.stop.engaged = true
    await expect(retriage()).resolves.toBe('stopped')
    control.stop.engaged = false
    grants[aeroAutonomyRepoKey(root)] = 'off'
    await expect(retriage()).resolves.toBe('not-granted')
    expect(asked).toBe(0)
    grants[aeroAutonomyRepoKey(root)] = 'suggest'
    await expect(retriage()).resolves.toBe('triaged')
    expect(asked).toBe(1)
    const [card] = (await readAeroKanbanPanel(root, ALLOW)).boards[0].cards
    expect(card.readiness).toMatchObject({ verdict: 'ready', stale: false })
    expect(card.clarifications).toEqual([expect.objectContaining({ answer: 'CSV' })])
  })

  it('judges an answer given during a triage once that triage ends', async () => {
    const control = defaultAeroAutonomyControl()
    control.grants[aeroAutonomyRepoKey(root)] = 'suggest'
    const ready = JSON.stringify({ checks: Array.from({ length: 8 }, () => true), risk: 'low' })
    const target = { path: root, board: 'work', card: cardId }
    await triageAeroKanbanPanel(target, ALLOW, {
      judge: async () => async () =>
        JSON.stringify({
          checks: [true, false, true, true, true, true, true, true],
          questions: [{ q: 'Which format?', options: ['CSV', 'JSON'], recommended: 0 }],
          risk: 'low'
        })
    })
    const id = (await readAeroKanbanPanel(root, ALLOW)).boards[0].cards[0].clarifications?.[0].id
    const answer = Promise.withResolvers<string>()
    const judging = Promise.withResolvers<void>()
    const running = triageAeroKanbanPanel(target, ALLOW, {
      judge: async () => () => {
        judging.resolve()
        return answer.promise
      }
    })
    await judging.promise
    await createAeroKanbanTools(root).call('kanban_card_answer', {
      board: 'work',
      card: cardId,
      answers: [{ id, answer: 'CSV' }]
    })
    const prompts: string[] = []
    const again = () =>
      retriageAnsweredAeroKanbanCard(target, ALLOW, {
        control: async () => control,
        judge: async () => async (prompt) => {
          prompts.push(prompt)
          return ready
        }
      })
    const waiting = [again(), again()]
    answer.resolve(ready)
    expect((await running).boards[0].cards[0].readiness?.stale).toBe(true)
    await expect(Promise.all(waiting)).resolves.toEqual(['triaged', 'triaged'])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('CSV')
    const [card] = (await readAeroKanbanPanel(root, ALLOW)).boards[0].cards
    expect(card.readiness?.stale).toBe(false)
  })
})
