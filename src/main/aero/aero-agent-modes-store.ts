import { readFileSync } from 'node:fs'
import type { Options as ClaudeAgentSdkOptions } from '@anthropic-ai/claude-agent-sdk'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  aeroAgentModesAppend,
  defaultAeroAgentModes,
  normalizeAeroAgentModes,
  type AeroAgentModes
} from '../../shared/aero/aero-agent-modes'
import { writePluginFileAtomically } from '../plugins/installation/plugin-atomic-file-write'

const FILE = 'aero-agent-modes.json'
let cached: AeroAgentModes | null = null
let writes: Promise<unknown> = Promise.resolve()

function modesPath(): string | null {
  return hasAppEnvironment() ? join(getAppEnvironment().getPath('userData'), FILE) : null
}

/** The saved modes; a missing or corrupt file is every mode off. */
export function readAeroAgentModes(): AeroAgentModes {
  if (cached) {
    return cached
  }
  const path = modesPath()
  try {
    cached = path ? normalizeAeroAgentModes(JSON.parse(readFileSync(path, 'utf8'))) : null
  } catch {
    cached = defaultAeroAgentModes()
  }
  return cached ?? defaultAeroAgentModes()
}

/** Saves one change after another, each onto the last, so a stale page never resets another's switch. */
export function writeAeroAgentModes(change: unknown): Promise<AeroAgentModes> {
  const path = modesPath()
  const write = writes.then(async () => {
    const current = readAeroAgentModes()
    if (!path) {
      return current
    }
    const modes = normalizeAeroAgentModes({
      ...current,
      ...(change && typeof change === 'object' ? change : {})
    })
    await mkdir(dirname(path), { recursive: true })
    await writePluginFileAtomically(path, `${JSON.stringify(modes, null, 2)}\n`)
    cached = modes
    return modes
  })
  writes = write.catch(() => undefined)
  return write
}

/** What a new chat's instructions gain from the modes; empty when all are off. */
export function aeroAgentModesInstructions(): string {
  return aeroAgentModesAppend(readAeroAgentModes())
}

/** `base` with the modes after it, the way a system prompt's append is joined. */
export function withAeroAgentModes(base: string | undefined): string | undefined {
  const modes = aeroAgentModesInstructions()
  if (!modes) {
    return base
  }
  return base ? `${base}\n\n${modes}` : modes
}

type ClaudeSystemPrompt = ClaudeAgentSdkOptions['systemPrompt']

/** Claude's preset prompt with the modes in its append; a custom prompt, or a bot's preamble
 *  already in the append, is the caller's own. */
export function claudeSystemPromptWithModes(prompt: ClaudeSystemPrompt): ClaudeSystemPrompt {
  if (prompt !== undefined && (typeof prompt !== 'object' || Array.isArray(prompt))) {
    return prompt
  }
  if (prompt?.type === 'custom' || prompt?.append) {
    return prompt
  }
  const append = withAeroAgentModes(prompt?.append)
  return append === prompt?.append
    ? prompt
    : { ...(prompt ?? { type: 'preset', preset: 'claude_code' }), append }
}
