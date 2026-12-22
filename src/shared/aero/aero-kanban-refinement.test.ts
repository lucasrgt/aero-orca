/* oxlint-disable unicorn/no-thenable -- SAFETY: `then` is the Given/When/Then field of the Kanban spec fixtures, not promise behavior. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAeroKanbanDocument, type AeroKanbanDocument } from './aero-kanban-document'
import { applyAeroKanbanTriage, saveAeroKanbanSpec } from './aero-kanban-refinement'
import { readString, readTables } from './aero-kanban-tables'
import { aeroKanbanCardTextHash } from './aero-kanban-text-hash'
import { aeroKanbanVerdict, type AeroKanbanTriageAnswer } from './aero-kanban-verdict'
import { viewAeroKanbanBoard } from './aero-kanban-view'
import {
  isAeroTomlTable,
  renderAeroTomlDocument,
  type AeroTomlTable
} from './aero-toml-document-writer'

const STAMP = '2026-11-29T12:00:00.123+00:00'
const BLOCKED = [true, false, true, true, true, true, true, true]
const fixture = (name: string): string =>
  readFileSync(join(import.meta.dirname, '__fixtures__', name), 'utf8')

function tableOf(value: unknown): AeroTomlTable {
  if (!isAeroTomlTable(value)) {
    throw new Error('expected a TOML table')
  }
  return value
}

function answer(overrides: Partial<AeroKanbanTriageAnswer> = {}): AeroKanbanTriageAnswer {
  return {
    checks: Array.from({ length: 8 }, () => true),
    assumptions: [],
    questions: [],
    split: [],
    story: 'As a user, I want the export, so that I can share it.',
    acceptance: [{ given: 'a board', when: 'I export it', then: 'a file is written' }],
    risk: 'low',
    estimateMin: 30,
    ...overrides
  }
}

function boardWith(...cards: AeroTomlTable[]): AeroKanbanDocument {
  const document = parseAeroKanbanDocument('name = "work"\ncard = []\n', 'work')
  document.tree.card = cards
  return document
}

function freshCard(): AeroTomlTable {
  return { id: 'export-1', title: 'Export the board', desc: 'Write it to a file.', touched: 'old' }
}

describe('the readiness verdict', () => {
  it('follows the rubric for every combination of the eight checks', () => {
    for (let mask = 0; mask < 256; mask += 1) {
      const checks = Array.from({ length: 8 }, (_, bit) => (mask & (1 << bit)) !== 0)
      const score = checks.filter(Boolean).length
      const expected = [1, 3, 5].some((index) => !checks[index])
        ? 'needs-clarification'
        : score >= 7
          ? 'ready'
          : score >= 5
            ? 'ready-with-plan-gate'
            : 'human'
      expect(aeroKanbanVerdict(checks)).toEqual({ verdict: expected, score })
    }
    expect(() => aeroKanbanVerdict([true])).toThrow(/exactly eight/)
  })
})

describe('a triage stored on a card', () => {
  it('asks only askable product questions, with options, bound to the judged text', () => {
    const card = freshCard()
    card.readiness_error = {
      error: 'timed out',
      at: 'x',
      text_hash: 'y',
      attempts: 1n,
      retry_after: ''
    }
    const judged = aeroKanbanCardTextHash(card)
    applyAeroKanbanTriage(
      boardWith(card),
      'export-1',
      answer({
        checks: BLOCKED,
        assumptions: ['Use the existing  export folder.', 'use the existing export folder.'],
        questions: [
          { question: '  Which   format? ', options: ['CSV', 'JSON', 'csv', ' '], recommended: 2 },
          { question: 'Open-ended?', options: [] },
          { question: 'Who?', options: ['Me', 'You'], recommended: 9 },
          { question: 'Third?', options: ['A', 'B'], recommended: 1 }
        ]
      }),
      judged,
      STAMP,
      { newId: () => 'qnew' }
    )
    expect(card.readiness).toEqual({
      verdict: 'needs-clarification',
      score: 7n,
      checks: BLOCKED,
      missing_questions: ['Which format?', 'Who?'],
      risk: 'low',
      estimate_min: 30n,
      triaged_at: STAMP,
      text_hash: judged
    })
    expect(readTables(card, 'clarifications')).toEqual([
      expect.objectContaining({
        question: 'Which format?',
        options: ['CSV', 'JSON'],
        recommended: 0n
      }),
      expect.objectContaining({ question: 'Who?', options: ['Me', 'You'], recommended: 0n })
    ])
    expect(card.spec).toEqual({
      story: 'As a user, I want the export, so that I can share it.',
      refined_at: STAMP,
      text_hash: judged,
      assumptions: ['Use the existing export folder.', 'Open-ended?', 'Third? -> B'],
      acceptance: [{ given: 'a board', when: 'I export it', then: 'a file is written' }]
    })
    expect(card.readiness_error).toBeUndefined()
    expect(card.touched).toBe('old')
    // the proposal is not card text, so storing it does not make the very same triage stale
    expect(aeroKanbanCardTextHash(card)).toBe(judged)
  })

  it('turns questions into assumptions when no blocker failed, and a blocker with nothing to ask into human', () => {
    const passing = freshCard()
    applyAeroKanbanTriage(
      boardWith(passing),
      'export-1',
      answer({
        questions: [{ question: 'Which format?', options: ['CSV', 'JSON'], recommended: 1 }]
      }),
      'hash',
      STAMP
    )
    expect(tableOf(passing.readiness).verdict).toBe('ready')
    expect(passing.clarifications).toBeUndefined()
    expect(tableOf(passing.spec).assumptions).toEqual(['Which format? -> JSON'])

    const blocked = freshCard()
    applyAeroKanbanTriage(
      boardWith(blocked),
      'export-1',
      answer({ checks: BLOCKED, questions: [{ question: 'What is missing?', options: [] }] }),
      'hash',
      STAMP
    )
    expect(tableOf(blocked.readiness)).toMatchObject({ verdict: 'human', missing_questions: [] })
  })

  it('keeps answered questions and a re-asked open one, never asks an answered one again', () => {
    const card = freshCard()
    card.clarifications = [
      {
        id: 'qold',
        question: 'Where?',
        answer: '',
        asked_at: 'then',
        answered_at: '',
        via: '',
        options: ['A', 'B'],
        tr: { lang: 'pt', question: 'Onde?', options: ['A', 'B'] }
      },
      {
        id: 'qdone',
        question: 'Which format?',
        answer: 'CSV',
        asked_at: 'a',
        answered_at: 'b',
        via: 'app'
      },
      { id: 'qgone', question: 'Obsolete?', answer: '', asked_at: 'a', answered_at: '', via: '' }
    ]
    applyAeroKanbanTriage(
      boardWith(card),
      'export-1',
      answer({
        checks: BLOCKED,
        questions: [
          { question: 'which  FORMAT?', options: ['CSV', 'JSON'] },
          { question: 'where?', options: ['Here', 'There'], recommended: 1 },
          { question: 'Who?', options: ['Me', 'You'] }
        ]
      }),
      'hash',
      STAMP,
      { newId: () => 'qnew' }
    )
    expect(readTables(card, 'clarifications')).toEqual([
      {
        id: 'qdone',
        question: 'Which format?',
        answer: 'CSV',
        asked_at: 'a',
        answered_at: 'b',
        via: 'app'
      },
      {
        id: 'qold',
        question: 'Where?',
        answer: '',
        asked_at: 'then',
        answered_at: '',
        via: '',
        options: ['Here', 'There'],
        recommended: 1n
      },
      {
        id: 'qnew',
        question: 'Who?',
        answer: '',
        asked_at: STAMP,
        answered_at: '',
        via: '',
        options: ['Me', 'You'],
        recommended: 0n
      }
    ])
    expect(tableOf(card.readiness).missing_questions).toEqual(['Where?', 'Who?'])
  })

  it("keeps the user's spec but refreshes the triage's assumptions, and drops a stale plan approval", () => {
    const card = freshCard()
    card.spec = {
      story: 'mine',
      refined_at: 'a',
      text_hash: '',
      edited: true,
      assumptions: ['old'],
      assumptions_tr: { lang: 'pt', items: ['velho'] },
      acceptance: []
    }
    card.readiness = {
      verdict: 'ready-with-plan-gate',
      gate_approved_hash: 'abc',
      future_field: 'kept'
    }
    applyAeroKanbanTriage(
      boardWith(card),
      'export-1',
      answer({ assumptions: ['new'] }),
      'hash',
      STAMP
    )
    expect(card.spec).toEqual({
      story: 'mine',
      refined_at: 'a',
      text_hash: '',
      edited: true,
      assumptions: ['new'],
      acceptance: []
    })
    expect(tableOf(card.readiness).gate_approved_hash).toBeUndefined()
    expect(tableOf(card.readiness).future_field).toBe('kept')
  })

  it('keeps a card that was cut into pieces a split parent, so it never runs itself', () => {
    const parent = freshCard()
    const child = { id: 'piece-1', title: 'Piece', split_from: 'export-1' }
    applyAeroKanbanTriage(
      boardWith(parent, child),
      'export-1',
      answer({
        checks: BLOCKED,
        questions: [{ question: 'Which?', options: ['A', 'B'] }],
        split: [
          { title: 'Again 1', desc: '' },
          { title: 'Again 2', desc: '' }
        ]
      }),
      'hash',
      STAMP
    )
    expect(tableOf(parent.readiness)).toMatchObject({
      verdict: 'split',
      split_into: ['piece-1'],
      missing_questions: []
    })
    expect(parent.clarifications).toBeUndefined()
    // a split parent is never told to be split again
    expect(tableOf(parent.spec).assumptions).toBeUndefined()
  })

  it('cuts a too-big card into new cards at the end of the board and leaves every other byte as it was', () => {
    const source = fixture('kanban-real-autopilot-trimmed.toml')
    const read = () => parseAeroKanbanDocument(source, 'autopilot')
    const cards = readTables(read().tree, 'card')
    const parents = new Set(cards.map((card) => readString(card, 'split_from')))
    const parent = cards.find(
      (card) => readString(card, 'split_from') === '' && !parents.has(readString(card, 'id'))
    )
    const id = readString(tableOf(parent), 'id')
    const pieces = [
      { title: 'Back end', desc: 'The API' },
      { title: 'Front end', desc: '' }
    ]
    const triage = (document: AeroKanbanDocument, split: 'split' | 'suggest') =>
      applyAeroKanbanTriage(document, id, answer({ split: pieces }), '', STAMP, { split })

    const whole = read()
    expect(triage(whole, 'suggest')).toEqual([])
    const kept = readTables(whole.tree, 'card').find((card) => readString(card, 'id') === id)
    expect(tableOf(tableOf(kept).spec).assumptions).toContain(
      'Too big for one run; worth splitting into: Back end; Front end.'
    )

    const cut = read()
    const ids = triage(cut, 'split')
    const written = parseAeroKanbanDocument(renderAeroTomlDocument(cut.tree), 'autopilot')
    const after = readTables(written.tree, 'card')
    expect(after.slice(cards.length).map((card) => readString(card, 'id'))).toEqual(ids)
    expect(after.slice(cards.length)).toEqual([
      expect.objectContaining({ title: 'Back end', desc: 'The API', split_from: id }),
      expect.objectContaining({ title: 'Front end', split_from: id })
    ])
    expect(tableOf(after[cards.indexOf(tableOf(parent))].readiness)).toMatchObject({
      verdict: 'split',
      split_into: ids
    })
    // put back what the triage may write on the parent, and the board is the original again
    written.tree.card = after
      .slice(0, cards.length)
      .map((card) => (readString(card, 'id') === id ? tableOf(parent) : card))
    expect(renderAeroTomlDocument(written.tree)).toBe(renderAeroTomlDocument(read().tree))
    // the pieces are final: the same answer never cuts the card, or a piece, again
    expect(triage(cut, 'split')).toEqual(ids)
    expect(
      applyAeroKanbanTriage(cut, ids[0], answer({ split: pieces }), '', STAMP, { split: 'split' })
    ).toEqual([])
    expect(readTables(cut.tree, 'card')).toHaveLength(cards.length + 2)
  })
})

describe('a spec the user writes', () => {
  it('counts as card text, keeps the triage assumptions and leaves the rest of a real board as it was', () => {
    const raw = fixture('kanban-real-autopilot-trimmed.toml')
    const document = parseAeroKanbanDocument(raw, 'autopilot')
    const target = readTables(document.tree, 'card').find(
      (card) =>
        isAeroTomlTable(card.spec) &&
        isAeroTomlTable(card.readiness) &&
        Array.isArray(card.spec.assumptions)
    )
    if (target === undefined) {
      throw new Error('no triaged card with assumptions in the fixture')
    }
    const id = readString(target, 'id')
    const previous = tableOf(target.spec)
    const touched = readString(target, 'touched')
    saveAeroKanbanSpec(
      document,
      id,
      {
        story: '  As a user, I can refine this card.  ',
        acceptance: [
          { given: 'A board exists', when: 'I save a spec', then: 'the edited spec persists' },
          { given: 'An incomplete criterion', when: 'I save', then: ' ' }
        ]
      },
      STAMP
    )
    expect(target.spec).toMatchObject({
      story: 'As a user, I can refine this card.',
      refined_at: STAMP,
      text_hash: readString(previous, 'text_hash'),
      edited: true,
      assumptions: previous.assumptions,
      acceptance: [
        { given: 'A board exists', when: 'I save a spec', then: 'the edited spec persists' }
      ]
    })
    expect(readString(target, 'touched')).toBe(touched)
    expect(viewAeroKanbanBoard(document.tree, '')).toMatchObject({
      card: expect.arrayContaining([
        expect.objectContaining({ id, readiness: expect.objectContaining({ stale: true }) })
      ])
    })

    const rendered = renderAeroTomlDocument(document.tree)
    const others = (tree: AeroTomlTable) =>
      readTables(tree, 'card').filter((card) => readString(card, 'id') !== id)
    expect(others(parseAeroKanbanDocument(rendered, 'autopilot').tree)).toEqual(
      others(parseAeroKanbanDocument(raw, 'autopilot').tree)
    )

    saveAeroKanbanSpec(document, id, { story: '  ', acceptance: [] }, STAMP)
    expect(target.spec).toBeUndefined()
    expect(() =>
      saveAeroKanbanSpec(document, 'missing', { story: 'x', acceptance: [] }, STAMP)
    ).toThrow(/not found/)
  })
})
