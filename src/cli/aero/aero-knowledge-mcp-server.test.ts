import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, test } from 'vitest'
import { createAeroKnowledgeMcpServer } from './aero-knowledge-mcp-server'

test('read-only MCP refuses a direct mutation call even when the caller ignores advertised tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-readonly-mcp-'))
  await mkdir(join(root, '.aerofortress', 'items'), { recursive: true })
  const server = createAeroKnowledgeMcpServer(root, 'test', { readOnly: true })
  const client = new Client({ name: 'adversarial-caller', version: 'test' })
  const [left, right] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([server.connect(left), client.connect(right)])
    expect((await client.listTools()).tools.some((tool) => tool.name === 'store')).toBe(false)
    const result = await client.callTool({
      name: 'store',
      arguments: {
        slug: 'facts',
        type: 'fact',
        provenance: 'observado',
        title: 'Unapproved write',
        body: 'Must not be stored',
        evidence: 'fixture'
      }
    })
    expect(result.isError).toBe(true)
    expect(await readdir(join(root, '.aerofortress', 'items'))).toEqual([])
  } finally {
    await client.close()
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})
