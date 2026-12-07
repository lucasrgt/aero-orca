// The packaged CLI cannot resolve the MCP SDK (a devDependency), so the main build bundles it behind this
// entry, the way `orca mcp connect` does through its bridge.
export { Server } from '@modelcontextprotocol/sdk/server/index.js'
export { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
export { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
