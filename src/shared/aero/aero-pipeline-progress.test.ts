import { describe, expect, it } from 'vitest'
import { AERO_PIPELINE_TOO_LARGE, parseAeroPipelineProgress } from './aero-pipeline-progress'

const RUN = `
[run]
id = "run-2"
name = "bugfix"
intent = "Fix the export"
phase = "red"
status = "running"
heartbeat = "2026-01-02T03:04:05Z"
owner_note = "an unknown key"

[[phase]]
id = "plan"
title = "Plan"
status = "done"

[[phase]]
id = "red"
status = "running"
gate = "human"
[[phase.step]]
id = "s1"
title = "Write the test"
status = "done"
[[phase.step]]
id = "s2"
status = "paused"
[[phase.sensor]]
id = "t-red"
label = "Test fails"
[[phase.sensor]]
id = "lint"

[[criteria]]
id = "c1"
statement = "The export opens"
`

const ledger = (runId: string): string => `
run_id = "${runId}"
[[attest]]
phase = "red"
sensor = "t-red"
ok = true
[[attest]]
phase = "criteria"
sensor = "c1"
ok = false
[[attest]]
phase = "plan"
sensor = "lint"
ok = true
`

const verdicts = (ledgerRaw: string | null): unknown => {
  const parsed = parseAeroPipelineProgress(RUN, ledgerRaw)
  return parsed.ok
    ? [...parsed.value.phases[1].sensors, ...parsed.value.criteria].map((entry) => entry.verdict)
    : parsed.issues
}

describe('parseAeroPipelineProgress', () => {
  it('reads the run, naming an untitled entry by its id and an unknown status as pending', () => {
    expect(parseAeroPipelineProgress(RUN, null)).toEqual({
      ok: true,
      value: {
        id: 'run-2',
        title: 'Fix the export',
        status: 'running',
        reason: '',
        heartbeat: Date.UTC(2026, 0, 2, 3, 4, 5),
        phases: [
          { title: 'Plan', status: 'done', human: false, steps: [], sensors: [] },
          {
            title: 'red',
            status: 'running',
            human: true,
            steps: [
              { title: 'Write the test', status: 'done' },
              { title: 's2', status: 'pending' }
            ],
            sensors: [
              { label: 'Test fails', verdict: 'pending' },
              { label: 'lint', verdict: 'pending' }
            ]
          }
        ],
        criteria: [{ statement: 'The export opens', verdict: 'pending' }]
      }
    })
  })

  it('takes proofs only from the ledger of this very run, each for its own phase', () => {
    expect(verdicts(ledger('run-2'))).toEqual(['pass', 'pending', 'fail'])
    expect(verdicts(ledger('run-1'))).toEqual(['pending', 'pending', 'pending'])
    expect(verdicts('run_id = "run-2"\n[[attest')).toEqual(['pending', 'pending', 'pending'])
  })

  it('refuses files past its limits instead of parsing them in the main process', () => {
    const tooLarge = { ok: false, issues: [AERO_PIPELINE_TOO_LARGE] }
    const run = (sensors: number) =>
      `[[phase]]\nid = "p"\n${'[[phase.sensor]]\nid = "s"\n'.repeat(sensors)}`
    expect(parseAeroPipelineProgress(run(1999), null).ok).toBe(true)
    expect(parseAeroPipelineProgress(run(2000), null)).toEqual(tooLarge)
    expect(parseAeroPipelineProgress(RUN, '#'.repeat(512 * 1024))).toEqual(tooLarge)
  })

  it('keeps the first of two proofs of one sensor', () => {
    const twice = '[[attest]]\nphase = "red"\nsensor = "lint"\n'
    expect(verdicts(`run_id = "run-2"\n${twice}ok = false\n${twice}ok = true`)).toEqual([
      'pending',
      'fail',
      'pending'
    ])
  })

  it('reports a file that is not a pipeline instead of throwing', () => {
    expect(parseAeroPipelineProgress('[run', null).ok).toBe(false)
    expect(parseAeroPipelineProgress('[[phase]]\ntitle = "no id"', null).ok).toBe(false)
  })
})
