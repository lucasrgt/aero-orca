// Per-command flag help for the direct `orca bot` commands (create, show, update, delete, send).
export const BOT_COMMAND_FLAG_HELP: Record<string, Record<string, string>> = {
  'bot create': {
    project: '--project <name>       Group this bot under a project name in the sidebar',
    role: '--role <role>          Fleet role: admiral (project/fleet orchestrator) or captain (territory owner)',
    territory: '--territory <scope>    Territory scope/paths owned by a captain bot',
    agent: '--agent <id>           Agent backend (run `orca bot agents` to list available ones)',
    model: '--model <id>           Default model id for the bot’s chats',
    effort:
      '--effort <level>       Reasoning effort option for the bot’s chats (e.g. low, medium, high)',
    'permission-mode':
      '--permission-mode <m>  Permission mode (default, acceptEdits, bypassPermissions, plan, full-access)',
    soul: '--soul <markdown>      Full SOUL.md contents for the bot',
    'soul-file': '--soul-file <path>     Read SOUL.md contents from a local file',
    'no-kickoff': '--no-kickoff           Skip the automatic first-run greeting turn',
    offer:
      '--offer                Propose the bot as an acceptance card instead of creating it directly'
  },
  'bot show': {
    bot: '--bot <name|id>        Bot name or id (also accepted positionally)'
  },
  'bot update': {
    bot: '--bot <name|id>        Bot name or id (also accepted positionally)',
    project: '--project <name>       Assign this bot to a project group in the sidebar',
    'clear-project': '--clear-project        Remove this bot from its project group',
    role: '--role <role>          Set fleet role (admiral or captain)',
    'clear-role': '--clear-role           Clear fleet role (revert to standard bot)',
    territory: '--territory <scope>    Set territory scope/paths for a captain bot',
    'clear-territory': '--clear-territory      Clear territory scope',
    'skill-project':
      '--skill-project <id>   Link a registered repo ID so the bot loads its project skills (repeatable)',
    'clear-skill-projects': '--clear-skill-projects Unlink all project skills from this bot',
    agent: '--agent <id>           Switch the bot’s agent backend',
    model: '--model <id>           Set the default model id for the bot’s chats',
    effort:
      '--effort <level>       Set reasoning effort option for the bot’s chats (e.g. low, medium, high)',
    'clear-model': '--clear-model          Reset launch model/options back to native chat defaults',
    'permission-mode': '--permission-mode <m>  Set permission mode',
    pause: '--pause                Pause the bot',
    resume: '--resume               Resume a paused bot',
    soul: '--soul <markdown>      Replace SOUL.md contents',
    'soul-file': '--soul-file <path>     Replace SOUL.md from a local file',
    'tidy-up': '--tidy-up <on|off>     Enable or disable periodic tidy-up'
  },
  'bot delete': {
    bot: '--bot <name|id>        Bot name or id (also accepted positionally)',
    yes: '--yes                  Confirm deleting the bot',
    'delete-folder': '--delete-folder        Also delete the bot’s home folder on disk'
  },
  'bot send': {
    bot: '--bot <name|id>        Bot name or id (also accepted positionally)',
    message: '--message <text>       Message text to send to the bot',
    'message-file': '--message-file <path>  Read message text from a local file',
    chat: '--chat <id>            Target a specific chat session id instead of the Home Chat'
  }
}
