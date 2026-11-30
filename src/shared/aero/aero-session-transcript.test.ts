import { expect, it } from 'vitest'
import { reconstructAeroTranscript } from './aero-session-transcript'

it('preserves event order and unknown fields and applies patches to the last matching event', () => {
  const legacy = [{ id: 'tool', text: 'first', extra: { value: 7 } }]
  const result = reconstructAeroTranscript(
    legacy,
    [
      JSON.stringify({ id: 'tool', text: 'second' }),
      JSON.stringify({ __patch: 'tool', fields: { text: 'finished', done: true } }),
      JSON.stringify({ id: 'reply', text: 'response' })
    ].join('\n')
  )
  expect(result).toEqual({
    events: [
      legacy[0],
      { id: 'tool', text: 'finished', done: true },
      { id: 'reply', text: 'response' }
    ],
    invalidRecords: 0,
    orphanedPatches: 0,
    sidecarRecords: 3
  })
  expect(legacy).toEqual([{ id: 'tool', text: 'first', extra: { value: 7 } }])
})

it('reports damaged records and orphan patches without discarding later valid events', () => {
  const result = reconstructAeroTranscript(
    [null],
    [
      'bad JSON',
      '[]',
      '{"__patch":"missing","fields":{}}',
      '{"id":"reply","text":"kept"}',
      '{"__patch":"reply","fields":null}'
    ].join('\n')
  )
  expect(result).toEqual({
    events: [{ id: 'reply', text: 'kept' }],
    invalidRecords: 4,
    orphanedPatches: 1,
    sidecarRecords: 4
  })
})
