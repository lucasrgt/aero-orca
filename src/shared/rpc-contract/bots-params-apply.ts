import { botTidyUp, patchTidyUp } from '../bots/bot-tidy-up'
import {
  botMemberSource,
  botSlackApps,
  withoutBotMember,
  withSlackMembersTagged,
  type Bot,
  type BotMember
} from '../bot-types'
import { botMembersFullError, planBotMemberAdds } from '../bots/bot-member-capacity'
import { botLookAround, patchLookAround } from '../bots/bot-look-around'
import { withBotOfferAnswer } from '../bots/bot-offer-answers'
import { withBotCancelledWait } from '../bots/bot-cancelled-waits'
import { withUnrecordedBotHomeAgents } from '../bots/bot-home-of'
import type { BotHostUpdates, BotUpdateParams } from './bots-params'

/** Who can ask after the people an update takes off and adds, applied to the list the host has now.
 *  Throws botMembersFullError, saving nothing, when an add would pass a limit. */
export function applyBotMemberUpdates(
  members: readonly BotMember[],
  updates: Pick<BotUpdateParams['updates'], 'removeMember' | 'removeMembers' | 'addMembers'>
): BotMember[] {
  const { removeMember, removeMembers = [], addMembers = [] } = updates
  let next = [...members]
  for (const key of [...(removeMember ? [removeMember] : []), ...removeMembers]) {
    next = withoutBotMember(next, key)
  }
  const plan = planBotMemberAdds(next, addMembers)
  if (!plan.ok) {
    throw botMembersFullError(plan.full)
  }
  return plan.members
}

/** A null permission mode clears the override, so the bot's chats follow the native chat default. */
export function applyBotUpdates(bot: Bot, updates: BotHostUpdates): Bot {
  const {
    permissionMode,
    launch,
    projectId,
    removeMember,
    removeMembers,
    addMembers,
    lookAround,
    tidyUp,
    offerAnswer,
    cancelledWait,
    project,
    role,
    territory,
    soul: _soul,
    lookAtRevision,
    lookAtEpoch,
    ...rest
  } = updates
  const next: Bot = { ...bot, ...rest }
  if (projectId === null) {
    delete next.projectId
  } else if (projectId !== undefined) {
    next.projectId = projectId
  }
  if (
    bot.generatedOverMascot &&
    lookAtRevision !== undefined &&
    lookAtEpoch === bot.avatarRevisionEpoch &&
    lookAtRevision === (bot.avatarRevision ?? 0) - 1 &&
    updates.avatar === undefined &&
    (updates.avatarColor !== undefined || updates.avatarOutfit !== undefined)
  ) {
    next.avatar = bot.generatedOverMascot
  }
  if (project === null || project === '') {
    delete next.project
  } else if (project !== undefined) {
    next.project = project
  }
  if (role === null) {
    delete next.role
  } else if (role !== undefined) {
    next.role = role
  }
  if (territory === null || territory === '') {
    delete next.territory
  } else if (territory !== undefined) {
    next.territory = territory
  }
  if (offerAnswer) {
    next.offerAnswers = withBotOfferAnswer(bot.offerAnswers, offerAnswer)
  }
  if (cancelledWait) {
    next.cancelledWaits = withBotCancelledWait(bot.cancelledWaits, cancelledWait)
  }
  if (lookAround) {
    next.lookAround = patchLookAround(botLookAround(bot), lookAround, Date.now())
  }
  if (tidyUp) {
    next.tidyUp = patchTidyUp(botTidyUp(bot), tidyUp, Date.now())
  }
  next.members = applyBotMemberUpdates(next.members, { removeMember, removeMembers, addMembers })
  // `slack` and `linear` mirror the first of their lists, for readers that know one workspace.
  if (rest.slackApps) {
    next.slack = rest.slackApps[0] ?? null
  } else if (rest.slack !== undefined) {
    next.slackApps = rest.slack ? [rest.slack] : []
  }
  if (next.slackApps) {
    // A workspace's people go with it, so a removed workspace never hands them to another.
    // Untagged people are the first workspace's as it was before this update.
    const first = botSlackApps(bot)[0] ?? botSlackApps(next)[0]
    const teams = new Set(next.slackApps.map((app) => app.teamId))
    const tagged = withSlackMembersTagged({
      members: next.members,
      slack: null,
      slackApps: first ? [first] : []
    }).members
    next.members = tagged.filter(
      (member) =>
        botMemberSource(member) !== 'slack' ||
        member.workspaceId === undefined ||
        teams.has(member.workspaceId)
    )
  }
  if (rest.linearWorkspaces) {
    next.linear = rest.linearWorkspaces[0] ?? null
  } else if (rest.linear !== undefined) {
    next.linearWorkspaces = rest.linear ? [rest.linear] : []
  }
  if (rest.discordServers) {
    // Drop Discord access entries for servers removed from this record.
    const guilds = new Set(rest.discordServers.map((server) => server.guildId))
    next.members = next.members.filter(
      (member) =>
        botMemberSource(member) !== 'discord' ||
        member.workspaceId === undefined ||
        guilds.has(member.workspaceId)
    )
  }
  if (rest.telegramBots) {
    // Drop Telegram access entries for bots removed from this record.
    const telegramBotIds = new Set(rest.telegramBots.map((entry) => entry.telegramBotId))
    next.members = next.members.filter(
      (member) =>
        botMemberSource(member) !== 'telegram' ||
        member.workspaceId === undefined ||
        telegramBotIds.has(member.workspaceId)
    )
  }
  if (rest.larkApps) {
    // Drop Lark access entries for apps removed from this record.
    const appIds = new Set(rest.larkApps.map((app) => app.appId))
    next.members = next.members.filter(
      (member) =>
        botMemberSource(member) !== 'lark' ||
        member.workspaceId === undefined ||
        appIds.has(member.workspaceId)
    )
  }
  if (permissionMode === null) {
    delete next.permissionMode
  } else if (permissionMode !== undefined) {
    next.permissionMode = permissionMode
  }
  if (launch) {
    next.launch = launch
  } else if (launch === null || (rest.agent !== undefined && rest.agent !== bot.agent)) {
    delete next.launch
  }
  return rest.agent !== undefined && rest.agent !== bot.agent
    ? withUnrecordedBotHomeAgents(next, bot.agent)
    : next
}
