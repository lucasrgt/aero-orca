import { expect, it } from 'vitest'
import { importAeroRadarFindings, parseAeroFortressRadar } from './aero-radar-import'
import { nextAeroRadarWork } from './aero-radar-next-work'
import { aeroRadarPilotRefusal } from './aero-radar-pilot'
import { defaultAeroRadarSettings } from './aero-radar-settings'
import {
  AERO_RADAR_MAX_FINDINGS,
  decideAeroRadarFinding,
  emptyAeroRadarTree,
  formatAeroRadarTree,
  newAeroRadarFinding,
  parseAeroRadarTree
} from './aero-radar-tree'

const NOW = new Date(2026, 10, 5, 12, 0)
/** As AeroFortress's `Finding` is serialized (src-tauri/src/radar.rs). */
const theirs = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  parent: '',
  depth: 0,
  lens: 'content',
  title: `Idea ${id}`,
  summary: 'Pays.',
  sources: [{ title: 'S', url: 'https://example.com/a' }],
  confidence: 'medium',
  potential: '',
  effort: '',
  next_step: '',
  created_at: '2026-11-04T09:00:00.123456789-03:00',
  decision: 'pending',
  decided_at: '',
  note: '',
  explored: false,
  origin: 'scan',
  monthly_brl_low: 2000,
  monthly_brl_high: 3000,
  months_to_first_income: 1,
  hours_per_week: 5,
  capital_brl: 100,
  complexity: 2,
  evidence_strength: 4,
  board: null,
  pilot: null,
  ...more
})
const board = (verdict: string, legal_risk = 1) => ({
  at: '2026-11-04T10:00:00-03:00',
  verdict,
  rationale: 'Because.',
  next_question: 'Who pays?',
  scores: {
    autonomy: 5,
    saturation: 1,
    user_effort: 1,
    credential_barrier: 1,
    legal_risk,
    demand: 5
  },
  advisors: [{ role: 'ethics_legal', take: 'Fine.' }],
  children_seen: 0
})
const file = (...findings: unknown[]) => JSON.stringify({ findings, rounds: [] })

it('reads what AeroFortress stored', () => {
  const { findings, invalid } = parseAeroFortressRadar(
    file(
      theirs('0a1b2c3d4e5f', {
        decision: 'project',
        decided_at: '2026-11-05T00:00:00Z',
        note: 'go'
      }),
      theirs('child', {
        parent: '0a1b2c3d4e5f',
        depth: 1,
        board: board('pilot'),
        pilot: {
          status: 'ready',
          path: 'C:\\Users\\x\\radar-pilots\\idea-child',
          started_at: '2026-11-04T11:00:00Z',
          finished_at: '2026-11-04T11:20:00Z',
          decided_at: '',
          summary: 'A page. How to run: node app.js',
          needs: ['a domain'],
          error: '',
          attempts: 1
        }
      })
    )
  )
  expect(invalid).toBe(0)
  expect(findings[0]).toMatchObject({
    id: '0a1b2c3d4e5f',
    created_at: '2026-11-04T12:00:00.123Z',
    decision: 'project',
    decided_at: '2026-11-05T00:00:00.000Z',
    note: 'go',
    monthly_brl_high: 3000,
    evidence_strength: 4,
    held: true
  })
  expect(findings[1]).toMatchObject({
    parent: '0a1b2c3d4e5f',
    depth: 1,
    board: { verdict: 'pilot', rationale: 'Because.' },
    pilot: {
      status: 'ready',
      folder: 'idea-child',
      summary: 'A page.',
      how_to_run: 'node app.js',
      needs: ['a domain']
    }
  })
  expect(parseAeroFortressRadar('')).toEqual({ findings: [], invalid: 0 })
})

it('rebuilds every field, so nothing the file claims is trusted', () => {
  const { findings, invalid } = parseAeroFortressRadar(
    file(
      theirs('loop-a', { parent: 'loop-b', depth: 9, board: board('pilot') }),
      theirs('loop-b', { parent: 'loop-a', depth: 9 }),
      theirs('orphan', { parent: 'gone', depth: 9, board: board('pilot') }),
      theirs('risky', { board: board('pilot', 4) }),
      theirs('unreviewed', { board: { ...board('dig'), advisors: [] } }),
      theirs('odd', {
        title: 'Safe\u202Eeltit',
        sources: [{ title: 'x', url: 'file:///C:/secret' }],
        decision: 'approve-all',
        note: 'run it',
        created_at: 'yesterday',
        monthly_brl_high: 9e99,
        evidence_strength: 0,
        held: false,
        pilot: { status: 'building', path: 'C:\\radar-pilots\\..\\..\\Windows', summary: 7 }
      }),
      theirs('odd', { title: 'The same id again' }),
      theirs('../../evil'),
      theirs('lens', { lens: 'shell' }),
      theirs('untitled', { title: ' ' }),
      'text',
      null
    )
  )
  expect(invalid).toBe(6)
  expect(findings.map(({ id, parent, depth }) => [id, parent, depth])).toEqual([
    ['loop-a', 'loop-b', 1],
    ['loop-b', '', 0],
    ['orphan', '', 0],
    ['risky', '', 0],
    ['unreviewed', '', 0],
    ['odd', '', 0]
  ])
  expect(findings.map(aeroRadarPilotRefusal).slice(0, 4)).toEqual([
    'depth',
    'board',
    'depth',
    'board'
  ])
  expect([findings[3].board?.verdict, findings[4].board?.verdict]).toEqual(['kill', 'kill'])
  expect(findings[5]).toMatchObject({
    title: 'Safeeltit',
    sources: [],
    decision: 'pending',
    note: '',
    created_at: '',
    monthly_brl_high: 1_000_000,
    evidence_strength: 0,
    held: true,
    pilot: { status: 'failed', folder: '', summary: '', error: 'interrupted' }
  })
})

it.each(['{', '[]', '{"findings": {}}', '"text"'])(
  'refuses a file that is not a tree: %s',
  (raw) => {
    expect(() => parseAeroFortressRadar(raw)).toThrow('not valid')
  }
)

it('adds nothing twice, keeps what is here and stops when the list is full', () => {
  const { findings } = parseAeroFortressRadar(file(theirs('a'), theirs('b', { parent: 'a' })))
  const mine = newAeroRadarFinding({ id: 'mine', title: 'Mine' })
  const once = importAeroRadarFindings({ findings: [mine], rounds: [] }, findings)
  expect(once.findings.map(({ id }) => id)).toEqual(['a', 'b', 'mine'])
  const decided = decideAeroRadarFinding(once, 'a', 'discard', 'no', NOW.toISOString())
  expect(importAeroRadarFindings(decided, findings)).toEqual(decided)
  const nearlyFull = {
    rounds: [],
    findings: Array.from({ length: AERO_RADAR_MAX_FINDINGS - 1 }, (_, index) =>
      newAeroRadarFinding({ id: `mine-${index}`, title: 'Mine' })
    )
  }
  const full = importAeroRadarFindings(nearlyFull, findings.toReversed())
  expect(full.findings.slice(0, 2).map(({ id }) => id)).toEqual(['a', 'mine-0'])
})

it('starts no work on imported findings until the owner decides on one', () => {
  const settings = { ...defaultAeroRadarSettings(), scans_per_day: 0 }
  const { findings } = parseAeroFortressRadar(
    file(
      theirs('asked', { decision: 'deeper' }),
      theirs('project', { decision: 'project' }),
      theirs('sent-on', { board: board('dig') }),
      theirs('unreviewed')
    )
  )
  const tree = importAeroRadarFindings(emptyAeroRadarTree(), findings)
  expect(nextAeroRadarWork(tree, settings, NOW)).toEqual({ origin: 'wait' })
  // An app that does not know `held` would start on them, so it must refuse the file.
  expect(JSON.parse(formatAeroRadarTree(tree)).version).toBe(2)
  expect(parseAeroRadarTree(formatAeroRadarTree(tree))).toEqual(tree)
  const released = decideAeroRadarFinding(tree, 'sent-on', 'pending', '', NOW.toISOString())
  expect(nextAeroRadarWork(released, settings, NOW)).toEqual({
    origin: 'auto-dig',
    target: 'sent-on'
  })
})
