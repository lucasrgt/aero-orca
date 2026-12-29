import { app } from 'electron'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { adoptAeroMcpServers } from './aero-import-mcp-adoption'

let started = false

/** Once per run: a profile built by `import apply` gets its personal MCP servers in the host's list. */
export function startAeroMcpAdoption(runtime: OrcaRuntimeService): void {
  if (started) {
    return
  }
  started = true
  void adoptAeroMcpServers(app.getPath('userData'), mcpHostListFolder(), () =>
    runtime.parts.events.notifyMcpServersChanged()
  ).catch((error: unknown) => {
    console.warn('[aero-import] could not adopt the staged MCP servers', error)
  })
}
