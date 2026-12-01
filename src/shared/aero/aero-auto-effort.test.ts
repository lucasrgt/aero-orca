import { describe, expect, it } from 'vitest'
import { toAgentLaunchPreferences } from '../agent-launch/choices/agent-launch-preferences'
import { terminalAgentChoices } from '../agent-launch/choices/agent-launch-choices'

describe('Auto effort on terminal launches', () => {
  it('never puts auto on a terminal launch, and keeps explicit levels', () => {
    expect(toAgentLaunchPreferences({ model: 'opus', effort: 'auto' }, 'claude')).toEqual({
      model: 'opus'
    })
    expect(
      terminalAgentChoices('claude', { model: 'opus', options: { effort: 'auto' } }).options
    ).toEqual({})
    expect(toAgentLaunchPreferences({ model: 'opus', effort: 'medium' }, 'claude')).toEqual({
      model: 'opus',
      effort: 'medium'
    })
  })
})
