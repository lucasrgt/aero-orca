import { describe, expect, it } from 'vitest'
import { toAgentLaunchPreferences } from '../agent-launch/choices/agent-launch-preferences'
import { terminalAgentChoices } from '../agent-launch/choices/agent-launch-choices'
import {
  nativeChatSessionChoiceLabel,
  sayNativeChatSessionOptionEnglish
} from '../native-chat/input/session-options/native-chat-session-option-labels'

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

describe('Auto effort labels', () => {
  const say = sayNativeChatSessionOptionEnglish
  it('labels only the effort Auto, never a permission mode valued auto', () => {
    expect(nativeChatSessionChoiceLabel({ value: 'auto', label: 'Auto' }, say, 'effort')).toBe(
      say('auto')
    )
    expect(
      nativeChatSessionChoiceLabel(
        { value: 'auto', label: 'Auto', picked: 'medium' },
        say,
        'effort'
      )
    ).toBe(say('autoPicked', { value0: say('medium') }))
    expect(
      nativeChatSessionChoiceLabel({ value: 'auto', label: 'Approve for me' }, say, 'permission')
    ).toBe('Approve for me')
  })
})
