# Auto effort

Claude native chats offer **Auto** next to the explicit effort levels, on models that list
Extra high. Explicit levels behave as before.

With Auto, each new turn is first rated by a bounded judge, which picks `low`, `medium`, `high`
or `xhigh`, never `max` and never Ultracode. The judge reads only what the person typed: stopped-turn
history and ride-along context that Orca adds to the message are left out. Long requests are cut
to their first 3000 characters.

The judge is Claude Haiku, run headless as the chat's own Claude command on the chat's account
(the `CLAUDE_CONFIG_DIR` of its launch). Its environment is rebuilt like the chat's, so an
`ANTHROPIC_API_KEY` the user rejected is never billed. It runs tool-free, with hooks disabled and
strict MCP config (or, where an enterprise MCP config forbids it, all MCP tools denied), in a
private temporary folder created once per Orca process. AI Vault hides these runs like chat naming
and dictation cleanup.

The judge is skipped, and the chat's last pick kept, for:

- short approvals and continuations ("ok", "go ahead", "pode ir", anything of two characters or
  fewer);
- typed slash commands;
- input joining a running turn, command turns and Orca mail notices, which carry no per-turn
  choices.

A failure, a 6 second timeout or an answer that is not one bare level keeps the last pick, else
`high`. Three failures in a row pause judging for that account for 30 minutes. An aborted send,
or a chat with no recorded launch, is not a failure.

A Claude CLI that cannot change effort in a running chat is never judged: the chat stays on the
level it launched with.

Claude never receives `auto`. A launch or resume, which has no prompt, starts on the chat's last
pick, else `high`. Picks live in memory per chat and are dropped when the chat is released or
closed, so the next launch starts on `high`. Terminal launches drop Auto like Ultracode. The
effort control shows what Auto runs on, for example "Auto (Medium)", while the saved choice stays
Auto.
