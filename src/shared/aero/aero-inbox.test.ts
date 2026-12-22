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

  it('keeps 200 notes, giving up read ones, then low, normal and high, the oldest of each first', () => {
    const priorities = ['high', 'normal', 'low', 'normal'] as const
    let notes: AeroInboxNote[] = []
    for (let at = 1; at <= 200; at += 1) {
      notes = add(notes, { summary: 's', priority: priorities[at - 1] ?? 'high' }, at).notes
    }
    notes = ackAeroInboxNotes(notes, ['n200'])
    const gone: string[] = []
    for (let at = 201; at <= 205; at += 1) {
      const next = add(notes, { summary: 's', priority: 'high' }, at).notes
      expect(next).toHaveLength(200)
      gone.push(...notes.filter((note) => !next.includes(note)).map((note) => note.id))
      notes = next
    }
    expect(gone).toEqual(['n200', 'n3', 'n2', 'n4', 'n1'])
    expect(add(notes, { summary: 's', priority: 'low' }, 206)).toEqual({ notes, id: null })
  })

  it('strips control and direction characters, keeping the lines of a body', () => {
    const { notes } = add(
      [],
      { summary: 'a\u202Eb\u0007\nc', body: 'x\r\n\u001B[31my\u2066\tz', source: 'r\u0000\u200Fs' },
      1
    )
    expect([notes[0].summary, notes[0].body, notes[0].source]).toEqual([
      'ab c',
      'x\n[31my\tz',
      'rs'
    ])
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
