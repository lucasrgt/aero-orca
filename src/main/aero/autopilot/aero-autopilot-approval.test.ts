import { expect, test } from 'vitest'
import { aeroAutopilotCardFingerprint } from './aero-autopilot-approval'
import type { AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'

test('approval binds generated specifications and answer provenance while allowing host progress', () => {
  const card: AeroTomlTable = {
    id: 'task',
    title: 'Deliver task',
    spec: { story: 'Original', edited: false },
    clarifications: [{ question: 'Which outcome?', answer: 'First', via: 'app' }]
  }
  const approved = aeroAutopilotCardFingerprint(card)
  expect(aeroAutopilotCardFingerprint({ ...card, autopilot_run: { state: 'running' } })).toBe(
    approved
  )
  expect(
    aeroAutopilotCardFingerprint({ ...card, spec: { story: 'Different', edited: false } })
  ).not.toBe(approved)
  expect(
    aeroAutopilotCardFingerprint({
      ...card,
      clarifications: [{ question: 'Which outcome?', answer: 'First', via: 'agent' }]
    })
  ).not.toBe(approved)
})
