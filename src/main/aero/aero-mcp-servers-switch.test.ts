import { expect, it } from 'vitest'
import { applyAeroMcpServersSwitch } from './aero-mcp-servers-switch'
import { isMcpServersFeatureEnabled } from '../mcp-servers/mcp-servers-feature'

it('turns the switch on for an Aero run that did not choose', () => {
  const env: NodeJS.ProcessEnv = {}
  expect(applyAeroMcpServersSwitch(env)).toBe(true)
  expect(env.ORCA_MCP_SERVERS).toBe('1')
  const blank: NodeJS.ProcessEnv = { ORCA_MCP_SERVERS: '' }
  expect(applyAeroMcpServersSwitch(blank)).toBe(true)
  expect(blank.ORCA_MCP_SERVERS).toBe('1')
})

it('keeps an explicit choice and leaves an upstream e2e run alone', () => {
  const off: NodeJS.ProcessEnv = { ORCA_MCP_SERVERS: '0' }
  expect(applyAeroMcpServersSwitch(off)).toBe(false)
  expect(off.ORCA_MCP_SERVERS).toBe('0')
  const e2e: NodeJS.ProcessEnv = {}
  expect(applyAeroMcpServersSwitch(e2e, { e2e: true })).toBe(false)
  expect(e2e.ORCA_MCP_SERVERS).toBeUndefined()
})

it('is the switch upstream reads: on after the call, off without it', () => {
  const previous = process.env.ORCA_MCP_SERVERS
  try {
    delete process.env.ORCA_MCP_SERVERS
    expect(isMcpServersFeatureEnabled()).toBe(false)
    applyAeroMcpServersSwitch()
    expect(isMcpServersFeatureEnabled()).toBe(true)
  } finally {
    if (previous === undefined) {
      delete process.env.ORCA_MCP_SERVERS
    } else {
      process.env.ORCA_MCP_SERVERS = previous
    }
  }
})
