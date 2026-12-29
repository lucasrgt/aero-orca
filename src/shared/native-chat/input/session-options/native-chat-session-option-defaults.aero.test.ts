import { expect, it } from 'vitest'
import {
  applyNativeChatSessionOptionSettingsMutation,
  structuredLaunchSeedOptions
} from './native-chat-session-option-defaults'

// Saved by a release from before Claude picks were kept per account.
const saved = {
  claude: { model: 'claude-opus-4-6', valuesByModel: { 'claude-opus-4-6': { effort: 'max' } } }
}

it('starts Claude chats on a pick saved without an account until Settings names a model', () => {
  const settings = { nativeChatSessionOptions: saved }
  expect(structuredLaunchSeedOptions(settings, 'claude', 'chat')).toEqual({
    model: 'claude-opus-4-6',
    effort: 'max',
    permissionMode: 'ask'
  })
  const effortOnly = { claude: { options: { effort: 'low' } } }
  expect(
    structuredLaunchSeedOptions({ ...settings, agentLaunchChoices: effortOnly }, 'claude', 'chat')
  ).toEqual({ model: 'claude-opus-4-6', effort: 'low', permissionMode: 'ask' })
  const pinned = { claude: { model: 'claude-sonnet-4-6' } }
  expect(
    structuredLaunchSeedOptions({ ...settings, agentLaunchChoices: pinned }, 'claude', 'chat')
  ).toEqual({ model: 'claude-sonnet-4-6', permissionMode: 'ask' })
})

it("prefers the account's own pick once it has one", () => {
  const next = applyNativeChatSessionOptionSettingsMutation(saved, {
    type: 'apply-picks',
    agent: 'claude',
    picks: [{ modelId: 'claude-sonnet-4-6', optionId: 'model', value: 'claude-sonnet-4-6' }]
  })
  expect(
    structuredLaunchSeedOptions({ nativeChatSessionOptions: next ?? undefined }, 'claude', 'chat')
  ).toEqual({ model: 'claude-sonnet-4-6', permissionMode: 'ask' })
})
