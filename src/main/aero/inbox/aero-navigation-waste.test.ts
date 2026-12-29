import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import type { JournalWriterCommit } from '../../native-chat/agent-session-journal/writing/journal-writer-changes'
import {
  aeroWorstNavigationWaste,
  createAeroNavigationObserver,
  type AeroTurnFiles
} from './aero-navigation-waste'

const root = resolve('project')
const paths = (area: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => join(root, area, `f${index}.ts`))
const files = (opened: string[], worked: string[]): AeroTurnFiles => ({
  opened: new Set(opened),
  worked: new Set(worked)
})

it('flags the most opened area only when it was hardly changed', () => {
  expect(
    aeroWorstNavigationWaste(root, files([...paths('src/a', 5), ...paths('src/b', 9)], []))
  ).toEqual({ area: 'src/b', opened: 9, worked: 0 })
  expect(aeroWorstNavigationWaste(root, files(paths('src/a', 6), paths('src/a', 2)))).toEqual({
    area: 'src/a',
    opened: 6,
    worked: 2
  })
  expect(aeroWorstNavigationWaste(root, files(paths('src/a', 6), paths('src/a', 3)))).toBeNull()
  expect(aeroWorstNavigationWaste(root, files(paths('src/a', 4), []))).toBeNull()
})

it('ignores files outside the project and at its root', () => {
  expect(aeroWorstNavigationWaste(root, files(paths('../other/src', 9), []))).toBeNull()
  expect(aeroWorstNavigationWaste(root, files(paths('.', 9), []))).toBeNull()
})

type Row = { body: Record<string, unknown>; agentId?: string }
const commit = (...rows: Row[]): JournalWriterCommit =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the observer reads.
  ({ publication: { items: rows } }) as unknown as JournalWriterCommit
const turn = (turnId: string, state: string): Row => ({ body: { kind: 'turn', turnId, state } })
const read = (path: string, agentId?: string): Row => ({
  body: { kind: 'tool-call', name: 'Read', input: { file_path: path }, state: 'running' },
  ...(agentId ? { agentId } : {})
})

it('counts only the root agent, within one turn it saw start, each file once', () => {
  const ended: { sessionId: string; opened: string[] }[] = []
  const observe = createAeroNavigationObserver((sessionId, { opened }) =>
    ended.push({ sessionId, opened: [...opened] })
  )
  const seen = paths('src/a', 5)
  // Imported history: no turn was seen starting.
  observe('s', commit(...seen.map((path) => read(path)), turn('old', 'completed')))
  expect(ended).toEqual([])

  observe('s', commit(turn('t1', 'running'), read(seen[0])))
  observe('s', commit(turn('t1', 'running'), ...seen.map((path) => read(path))))
  observe('s', commit(read(join(root, 'src/a/sub.ts'), 'subagent')))
  observe('other', commit(read(join(root, 'src/a/other.ts'))))
  observe('s', commit(turn('t1', 'completed')))
  expect(ended).toEqual([{ sessionId: 's', opened: seen }])

  // Nothing carries over, and a repeated end is not a second turn.
  observe('s', commit(turn('t1', 'completed'), turn('t2', 'running'), read(seen[0])))
  observe('s', commit(turn('t2', 'interrupted')))
  expect(ended).toHaveLength(1)
})
