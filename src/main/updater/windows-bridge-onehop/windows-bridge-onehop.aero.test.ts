import { expect, it } from 'vitest'
import {
  isWindowsBridgeOneHopEnabled,
  WINDOWS_BRIDGE_ONEHOP_ENABLED,
  WINDOWS_BRIDGE_ONEHOP_ENV
} from './config'

it('keeps the one-hop install of an upstream release off by default', () => {
  expect(WINDOWS_BRIDGE_ONEHOP_ENABLED).toBe(false)
  expect(isWindowsBridgeOneHopEnabled({})).toBe(false)
  expect(isWindowsBridgeOneHopEnabled({ [WINDOWS_BRIDGE_ONEHOP_ENV]: '0' })).toBe(false)
  expect(isWindowsBridgeOneHopEnabled({ [WINDOWS_BRIDGE_ONEHOP_ENV]: 'false' })).toBe(false)
})
