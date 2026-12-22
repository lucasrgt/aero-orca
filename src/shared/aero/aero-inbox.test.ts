import { describe, expect, it } from 'vitest'
import {
  ackAeroInboxNotes,
  depositAeroInboxNote,
  parseAeroInboxFile,
  type AeroInboxDeposit,
  type AeroInboxNote
} from './aero-inbox'

const add = (notes: AeroInboxNote[], deposit: AeroInboxDeposit, at: number) =>
  depositAeroInboxNote(notes, deposit, { id: `n${at}`, at })

describe('the inbox rules', () => {
  it('drops a repeat of an unread note, but not of a read one', () => {
    const first = add([], { summary: 'a', dedupeKey: 'k' }, 1)
    const again = add(first.notes, { summary: 'b', dedupeKey: 'k' }, 2)
    expect(again.id).toBe('n1')
    expect(again.notes).toEqual(first.notes)
    const later = add(ackAeroInboxNotes(first.notes, ['n1']), { summary: 'b', dedupeKey: 'k' }, 3)
    expect(later.notes.map((note) => [note.id, note.read])).toEqual([
      ['n3', false],
      ['n1', true]
    ])
  })

  it('replaces the unread note of a coalesce key and counts it', () => {
    const first = add([], { summary: 'a', coalesceKey: 'k' }, 1)
    const other = add(first.notes, { summary: 'other' }, 2)
    const next = add(other.notes, { summary: 'b', coalesceKey: 'k' }, 3)
    expect(next.id).toBe('n1')
    expect(next.notes.map((note) => [note.id, note.summary, note.count, note.at])).toEqual([
      ['n1', 'b', 2, 3],
      ['n2', 'other', 1, 2]
    ])
  })

  it('keeps 200 notes, giving up the oldest read ones before any unread', () => {
    let notes: AeroInboxNote[] = []
    for (let at = 1; at <= 200; at += 1) {
      notes = add(notes, { summary: 's' }, at).notes
    }
    notes = add(ackAeroInboxNotes(notes, ['n150']), { summary: 's' }, 201).notes
    expect(notes).toHaveLength(200)
    expect(notes.some((note) => note.id === 'n150')).toBe(false)
    expect(notes.at(-1)?.id).toBe('n1')
    notes = add(notes, { summary: 's' }, 202).notes
    expect(notes).toHaveLength(200)
    expect(notes.at(-1)?.id).toBe('n2')
  })

  it('refuses an empty summary and reads back only what it wrote', () => {
    expect(() => add([], { summary: '  ' }, 1)).toThrow('summary is required')
    const { notes } = add([], { summary: 'a', body: 'b' }, 1)
    const raw = JSON.stringify({ schema: 1, project: 'p', notes })
    expect(parseAeroInboxFile(raw)?.notes).toEqual(notes)
    expect(parseAeroInboxFile(raw.slice(0, -1))).toBeNull()
    expect(parseAeroInboxFile(raw.replace('"schema":1', '"schema":2'))).toBeNull()
  })
})
