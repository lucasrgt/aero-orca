import type { Translate } from '@/i18n/use-translate'
import { ownWorkspaceValues } from '@/lib/workspace/ownership/own-workspace-entries'
import { useAppStore } from '@/store/index'
import { chatTabLabel } from '../../tab-bar/model/tab-bar-item-label'
import type { AeroAutonomyLevel } from '../../../../../shared/aero/aero-autonomy-control'
import type {
  AeroStateChange,
  AeroStateFileFailure,
  AeroStateSkip,
  AeroStateValue
} from '../../../../../shared/aero/state-transfer/aero-state-file'
import { formatApiSpendUsd } from '../../../../../shared/agent-usage/display/api-spend-format'

function settingLabel(key: string, t: Translate): string {
  switch (key) {
    case 'chatCleanup.enabled':
      return t('aero.state.setting.chatCleanup', 'Clear idle chats automatically')
    case 'chatCleanup.idleDays':
      return t('aero.state.setting.idleDays', 'Idle days before clearing')
    case 'quotaAlerts.session':
      return t('aero.state.setting.quotaSession', 'Session quota warning (%)')
    case 'quotaAlerts.weekly':
      return t('aero.state.setting.quotaWeekly', 'Weekly quota warning (%)')
    case 'sessionStrip':
      return t('aero.state.setting.sessionStrip', 'Agent tab strip')
    case 'newChatDialog':
      return t('aero.state.setting.newChatDialog', 'Dialog when creating a chat')
    case 'quickCapture':
      return t('aero.state.setting.quickCapture', 'Quick capture shortcut')
    case 'loopRotation':
      return t('aero.state.setting.loopRotation', 'Loops clear a full chat and go on')
    case 'agentModes.noHesitation':
      return t('aero.state.setting.noHesitation', 'No Hesitation mode')
    case 'agentModes.autoDecide':
      return t('aero.state.setting.autoDecide', 'No Hesitation: decide alone')
    case 'agentModes.autoFollowUp':
      return t('aero.state.setting.autoFollowUp', 'No Hesitation: follow up alone')
    case 'agentModes.ship':
      return t('aero.state.setting.ship', 'No Hesitation: commit or push')
    case 'agentModes.economy':
      return t('aero.state.setting.economy', 'Economy mode')
    case 'agentModes.grill':
      return t('aero.state.setting.grill', 'Grill mode')
    case 'agentModes.single':
      return t('aero.state.setting.single', 'Single session mode')
    case 'agentModes.openSrc':
      return 'OpenSrc'
    case 'autonomy.weeklyPct':
      return t('aero.state.setting.weeklyPct', 'Weekly autonomy budget (%)')
    case 'autonomy.freePct':
      return t('aero.state.setting.freePct', 'Free window budget (%)')
    case 'spendCaps.daily':
      return t('aero.state.setting.capDaily', 'Dollar budget per day')
    case 'spendCaps.loop':
      return t('aero.state.setting.capLoop', 'Dollar budget per loop')
    case 'spendCaps.agent':
      return t('aero.state.setting.capAgent', 'Dollar budget per agent')
    default:
      return key
  }
}

function valueText(key: string, value: AeroStateValue, t: Translate): string {
  if (typeof value === 'boolean') {
    return value ? t('aero.state.on', 'on') : t('aero.state.off', 'off')
  }
  if (value === null) {
    return t('aero.state.unset', 'not set')
  }
  if (typeof value === 'number' && key.startsWith('spendCaps.')) {
    return formatApiSpendUsd(value)
  }
  return value === 'off' ? t('aero.state.off', 'off') : String(value)
}

function levelText(level: AeroAutonomyLevel, t: Translate): string {
  switch (level) {
    case 'off':
      return t('aero.state.level.off', 'no autonomy')
    case 'suggest':
      return t('aero.state.level.suggest', 'may suggest')
    case 'pr':
      return t('aero.state.level.pr', 'may open PRs')
    case 'merge':
      return t('aero.state.level.merge', 'may merge')
    case 'deploy':
      return t('aero.state.level.deploy', 'may deploy')
  }
}

function readChatName(sessionId: string, t: Translate): string | undefined {
  const tab = ownWorkspaceValues(useAppStore.getState().unifiedTabsByWorktree)
    .flat()
    .find((entry) => entry.contentType === 'agent-session' && entry.entityId === sessionId)
  return tab && (tab.customLabel ?? chatTabLabel(tab.label, t))
}

export type AeroStateLine = { label: string; subject?: string; before?: string; after: string }

export function aeroStateChangeLine(
  change: AeroStateChange,
  t: Translate,
  locale: string | undefined
): AeroStateLine {
  switch (change.area) {
    case 'setting':
      return {
        label: settingLabel(change.key, t),
        before: valueText(change.key, change.before, t),
        after: valueText(change.key, change.after, t)
      }
    case 'grant':
      return {
        label: t('aero.state.grant', 'Autopilot authorization'),
        subject: change.subject,
        before: levelText(change.before, t),
        after: levelText(change.after, t)
      }
    case 'report-only':
      return {
        label: t('aero.state.reportOnly', 'Decisions wait for the morning report'),
        subject: change.subject,
        before: valueText('', change.before, t),
        after: valueText('', change.after, t)
      }
    case 'data-store':
      return {
        label: t('aero.state.dataStore', 'Boards and knowledge folder'),
        subject: change.subject,
        before: change.before ?? t('aero.state.storeInProject', 'in the project'),
        after: change.after ?? t('aero.state.storeInProject', 'in the project')
      }
    case 'scheduled':
      return {
        label: t('aero.state.scheduledTo', 'Scheduled message to {{chat}}', {
          chat:
            readChatName(change.sessionId, t) ??
            t('aero.state.unknownChat', 'a chat not open here ({{id}})', { id: change.sessionId })
        }),
        subject: change.text,
        ...(change.removed ? { before: new Date(change.runAt).toLocaleString(locale) } : {}),
        after: change.removed
          ? t('aero.state.removed', 'removed')
          : new Date(change.runAt).toLocaleString(locale)
      }
  }
}

export function aeroStateSkipText(skip: AeroStateSkip, t: Translate): string {
  switch (skip.reason) {
    case 'missing-folder':
      return t('aero.state.skip.missingFolder', 'this folder does not exist here')
    case 'not-local':
      return t('aero.state.skip.notLocal', 'network and WSL folders are not opened from a file')
    case 'store-unusable':
      return t('aero.state.skip.storeUnusable', 'its external folder cannot be used here')
    case 'past':
      return t('aero.state.skip.past', 'its time has passed')
    case 'too-far':
      return t('aero.state.skip.tooFar', 'it is more than 7 days away')
  }
}

export function aeroStateFailureText(failure: AeroStateFileFailure, t: Translate): string {
  switch (failure) {
    case 'too-big':
      return t('aero.state.failure.tooBig', 'The file is too big to be an Aero export.')
    case 'unreadable':
      return t('aero.state.failure.unreadable', 'The file could not be read.')
    case 'not-aero':
      return t('aero.state.failure.notAero', 'This is not an Aero export.')
    case 'other-version':
      return t('aero.state.failure.otherVersion', 'Another version of Aero wrote this file.')
    case 'invalid':
      return t('aero.state.failure.invalid', 'The file has values Aero does not accept.')
  }
}

/** Each row with a key from its contents; equal rows are told apart by which of them it is. */
export function keyedAeroStateRows<T extends object>(rows: readonly T[]): [string, T][] {
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const text = JSON.stringify(row)
    const count = (seen.get(text) ?? 0) + 1
    seen.set(text, count)
    return [`${count}:${text}`, row]
  })
}
