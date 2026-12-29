import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_NOTES = [
  'A bot lives on the computer that runs the command, in ~/.orca/bots/<folder>.'
]
export const BOT_CONFIG_FLAGS = [
  'name',
  'project',
  'role',
  'territory',
  'agent',
  'model',
  'effort',
  'permission-mode',
  'avatar',
  'avatar-color',
  'soul',
  'soul-file'
] as const

/** Direct inspect, edit, delete and message commands for the bots on this computer. */
export const BOT_MANAGE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'show'],
    summary: 'Show a bot’s configuration, tools (MCP servers), SOUL.md and MEMORY.md',
    usage: 'orca bot show <bot> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot'],
    positionalArgs: ['bot'],
    notes: BOT_NOTES
  },
  {
    path: ['bot', 'update'],
    summary:
      'Update a bot’s name, project, role, territory, agent, model, permissions, avatar, pause or SOUL.md',
    usage:
      'orca bot update <bot> [--name <name>] [--project <name> | --clear-project] [--role admiral|captain | --clear-role] [--territory <scope> | --clear-territory] [--skill-project <repoId>]... [--clear-skill-projects] [--agent <agent>] [--model <model> | --clear-model] [--effort <level>] [--permission-mode <mode>] [--avatar <emoji|mascot>] [--avatar-color <color>] [--pause | --resume] [--soul <markdown> | --soul-file <path>] [--tidy-up on|off] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'bot',
      ...BOT_CONFIG_FLAGS,
      'skill-project',
      'clear-skill-projects',
      'clear-project',
      'clear-role',
      'clear-territory',
      'clear-model',
      'pause',
      'resume',
      'tidy-up'
    ],
    repeatableFlags: ['skill-project'],
    booleanFlags: [
      'clear-skill-projects',
      'clear-project',
      'clear-role',
      'clear-territory',
      'clear-model',
      'pause',
      'resume'
    ],
    positionalArgs: ['bot'],
    notes: BOT_NOTES
  },
  {
    path: ['bot', 'delete'],
    destructive: true,
    summary: 'Delete a bot (pass --yes; add --delete-folder to also remove its home folder)',
    usage: 'orca bot delete <bot> --yes [--delete-folder] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'yes', 'delete-folder'],
    booleanFlags: ['delete-folder'],
    positionalArgs: ['bot'],
    notes: BOT_NOTES
  },
  {
    path: ['bot', 'agents'],
    summary: 'List chat agents available for bots on this host (or --environment)',
    usage: 'orca bot agents [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: BOT_NOTES
  },
  {
    path: ['bot', 'send'],
    summary: 'Send a message directly to a bot’s Home Chat (or a specific --chat session)',
    usage: 'orca bot send <bot> (--message <text> | --message-file <path>) [--chat <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'message', 'message-file', 'chat'],
    positionalArgs: ['bot'],
    notes: BOT_NOTES
  }
]
