import { isDeepStrictEqual } from 'node:util'
import { splitByteOrderMark } from '../../shared/text/byte-order-mark'
import { insertJsonProperties } from '../mcp-servers/agent-configs/json-property-insertion'
import { removeJsonProperty } from '../mcp-servers/agent-configs/json-property-removal'

export const CLAUDE_DESKTOP_CONFIG_FILE = 'claude_desktop_config.json'
/** Not AeroFortress's own `aerofortress` key, so both apps can be linked at once. */
export const AERO_CLAUDE_DESKTOP_SERVER = 'aero-orca'
const SERVERS = 'mcpServers'

/** Keys beyond these are the user's own, kept as they are. */
export type ClaudeDesktopServer = {
  command: string
  args: string[]
  env?: Record<string, unknown>
  [key: string]: unknown
}

/** The file is not the JSON Claude Desktop reads, so Aero Orca neither guesses at it nor writes it. */
export class ClaudeDesktopConfigError extends Error {
  constructor(readonly file: string) {
    super(`${file} is not a readable Claude Desktop config`)
    this.name = 'ClaudeDesktopConfigError'
  }
}

type JsonObject = Record<string, unknown>
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

type ParsedConfig = { root: JsonObject; servers: JsonObject | undefined }

/** Strict on purpose: comments, a cut-off file or a non-object `mcpServers` are refused. Blank is empty. */
function parseConfig(text: string, file: string): ParsedConfig {
  if (text.trim() === '') {
    return { root: {}, servers: undefined }
  }
  let root: unknown
  try {
    root = JSON.parse(text)
  } catch {
    throw new ClaudeDesktopConfigError(file)
  }
  if (!isObject(root)) {
    throw new ClaudeDesktopConfigError(file)
  }
  const servers = root[SERVERS]
  if (servers !== undefined && !isObject(servers)) {
    throw new ClaudeDesktopConfigError(file)
  }
  return { root, servers }
}

/** Aero Orca's entry as the file holds it; undefined when the file has none. */
export function readAeroClaudeDesktopEntry(raw: string | null, file: string): unknown {
  const { servers } = parseConfig(splitByteOrderMark(raw ?? '').text, file)
  return servers && Object.hasOwn(servers, AERO_CLAUDE_DESKTOP_SERVER)
    ? servers[AERO_CLAUDE_DESKTOP_SERVER]
    : undefined
}

/**
 * The file's text with Aero Orca's entry set to `entry`, or taken out with null. Only that entry's bytes
 * change; the result is parsed again and must differ from the original in nothing else.
 */
export function withAeroClaudeDesktopEntry(
  raw: string | null,
  file: string,
  entry: ClaudeDesktopServer | null
): string {
  const { bom, text } = splitByteOrderMark(raw ?? '')
  const { root, servers } = parseConfig(text, file)
  const { [AERO_CLAUDE_DESKTOP_SERVER]: previous, ...others } = servers ?? {}
  if (entry === null && previous === undefined) {
    return raw ?? ''
  }
  const without = removeJsonProperty(text, [SERVERS, AERO_CLAUDE_DESKTOP_SERVER])
  const next =
    entry === null
      ? without
      : servers
        ? insertJsonProperties(without, [SERVERS], [[AERO_CLAUDE_DESKTOP_SERVER, entry]])
        : insertJsonProperties(
            text.trim() === '' ? '{}\n' : text,
            [],
            [[SERVERS, { [AERO_CLAUDE_DESKTOP_SERVER]: entry }]]
          )
  const expected = {
    ...root,
    [SERVERS]: entry === null ? others : { ...others, [AERO_CLAUDE_DESKTOP_SERVER]: entry }
  }
  if (next === null || !isDeepStrictEqual(parseConfig(next, file).root, expected)) {
    throw new ClaudeDesktopConfigError(file)
  }
  return bom + next
}
