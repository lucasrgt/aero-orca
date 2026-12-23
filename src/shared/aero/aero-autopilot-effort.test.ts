import { expect, test } from 'vitest'
import { aeroEffortFromLabels, aeroRunEffort, aeroRunEffortArgs } from './aero-autopilot-effort'

test('no card text or label gets an unattended run more than extra high effort', () => {
  for (const level of ['max', 'ULTRA', ' ultracode ', 'xhigh']) {
    expect(aeroRunEffort(level, 'low')).toEqual({ effort: 'xhigh', source: 'card' })
    expect(aeroEffortFromLabels(['bug', `Effort:${level}`])).toBe('xhigh')
  }
  expect(aeroRunEffortArgs('xhigh')).toEqual([
    '--effort',
    'xhigh',
    '--settings',
    '{"alwaysThinkingEnabled":true}'
  ])
})

test('anything else is Auto, which follows the risk the triage found', () => {
  for (const field of ['', 'auto', 'hihg', '--max-budget-usd 99']) {
    expect(aeroRunEffort(field, 'low')).toEqual({ effort: 'medium', source: 'auto' })
    expect(aeroRunEffort(field, 'medium')).toEqual({ effort: 'high', source: 'auto' })
  }
  expect(aeroEffortFromLabels(['effort:auto', 'effort:hihg', 'effort:low'])).toBe('low')
})
