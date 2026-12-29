// Fork: the `orca bot create` flags that name a bot's agent, role, permissions, soul and template.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  AGENT_CHAT_PERMISSION_MODES,
  type AgentChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS, isBotAgent, type BotAgent } from '../../shared/bot-types'
import { BOT_ROLES, isBotRole, type BotRole } from '../../shared/bots/bot-fleet-role'
import { BOT_TEMPLATES, botTemplate } from '#shared/bots/create/bot-templates'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

export function parseBotAgentFlag(value: string | undefined): BotAgent | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!isBotAgent(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--agent must be one of: ${BOT_AGENTS.join(', ')}`
    )
  }
  return value
}

export function parseBotRoleFlag(value: string | undefined): BotRole | undefined {
  if (value === undefined) {
    return undefined
  }
  const normalized = value.trim().toLowerCase()
  if (!isBotRole(normalized)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--role must be one of: ${BOT_ROLES.join(', ')}`
    )
  }
  return normalized
}

export function parseBotPermissionModeFlag(
  value: string | undefined
): AgentChatPermissionMode | undefined {
  if (value === undefined) {
    return undefined
  }
  const match = AGENT_CHAT_PERMISSION_MODES.find((mode) => mode === value)
  if (!match) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--permission-mode must be one of: ${AGENT_CHAT_PERMISSION_MODES.join(', ')}`
    )
  }
  return match
}

export async function readSoulFlags(
  flags: Map<string, string | boolean>,
  cwd: string
): Promise<string | undefined> {
  const inline = getOptionalStringFlag(flags, 'soul')
  const filePath = getOptionalStringFlag(flags, 'soul-file')
  if (inline !== undefined && filePath !== undefined) {
    throw new RuntimeClientError('invalid_argument', 'Pass either --soul or --soul-file, not both.')
  }
  if (filePath !== undefined) {
    return await readFile(resolve(cwd, filePath), 'utf8')
  }
  return inline
}

export function resolveTemplate(flags: Map<string, string | boolean>) {
  const templateId = getOptionalStringFlag(flags, 'template')
  const template = templateId === undefined ? null : botTemplate(templateId)
  if (templateId !== undefined && !template) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--template is one of: ${BOT_TEMPLATES.map((entry) => entry.id).join(', ')}`
    )
  }
  return template
}
