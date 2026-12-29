import { formatAgentTypeLabel } from '../../../shared/agent-status/presentation/agent-type-label'
import type { RuntimeWorktreePsSummary } from '../../../shared/worktree/catalog/runtime-worktree-contracts'
import type { Automation } from '../../../shared/automations/automation-definition'
import { formatAutomationScheduleTime } from '../../../shared/automations/scheduling/automation-schedules'
import { botAutomationWhenParts } from '#shared/bots/automations/bot-automation-when'
import { translate } from '../../host/aero-translate-port'
import type { AeroPhoneCard } from './aero-phone-buttons'
import { aeroPhoneLine, aeroPhoneWhen } from './aero-phone-text'

/** More would not fit in one message. */
const MAX_LISTED = 12
const MAX_PROJECT_BUTTONS = 10
const PICK_TTL_MS = 10 * 60_000

/** A project of the app, on this computer or on a remote host. */
export type AeroPhonePlace = { id: string; name: string }

export type AeroPhoneRoutine = Pick<
  Automation,
  'name' | 'enabled' | 'rrule' | 'dtstart' | 'on' | 'nextRunAt'
> & { projectId: string; project: string }

export type AeroPhoneWorkspace = Pick<
  RuntimeWorktreePsSummary,
  'repoId' | 'repo' | 'displayName' | 'branch' | 'agents' | 'botHome'
>

export type AeroPhoneListDeps = {
  places: () => AeroPhonePlace[]
  routines: () => AeroPhoneRoutine[]
  /** Every workspace of the app with the agents open in it. */
  workspaces: () => Promise<AeroPhoneWorkspace[]>
  language: () => string
}

const placeName = (place: AeroPhonePlace | null): string =>
  place ? aeroPhoneLine(place.name, 80) : translate('aero.phone.allProjects', 'all projects')

function listText(title: string, rows: readonly string[]): string {
  const more = rows.length - MAX_LISTED
  return [
    title,
    ...rows.slice(0, MAX_LISTED),
    ...(more > 0
      ? [translate('aero.phone.listMore', 'And {{total}} more in the app.', { total: more })]
      : [])
  ].join('\n')
}

/** The words of the Automations page, whose own formatter lives in the window. */
function scheduleText(routine: AeroPhoneRoutine, language: string): string {
  const parts = botAutomationWhenParts(routine).map((part) => {
    if (part.kind === 'event') {
      return translate('aero.phone.onEvent', 'on an event')
    }
    const { schedule } = part
    switch (schedule.kind) {
      case 'hourly':
        return translate(
          'auto.components.automations.automation.schedule.label.a95afb7483',
          'Hourly at :{{minute}}',
          { minute: String(schedule.minute).padStart(2, '0') }
        )
      case 'daily':
        return translate(
          'auto.components.automations.automation.schedule.label.280ccd2701',
          'Daily at {{time}}',
          { time: formatAutomationScheduleTime(schedule.hour, schedule.minute) }
        )
      case 'weekdays':
        return translate(
          'auto.components.automations.automation.schedule.label.3f1422adc1',
          'Weekdays at {{time}}',
          { time: formatAutomationScheduleTime(schedule.hour, schedule.minute) }
        )
      case 'weekly':
        return translate(
          'auto.components.automations.automation.schedule.label.cc71e252ba',
          '{{day}}s at {{time}}',
          {
            // 2 January 2000 was a Sunday.
            day: new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
              Date.UTC(2000, 0, 2 + schedule.dayOfWeek)
            ),
            time: formatAutomationScheduleTime(schedule.hour, schedule.minute)
          }
        )
      case 'custom':
        return (
          schedule.expression ??
          translate(
            'auto.components.automations.automation.schedule.label.ba20c92073',
            'Custom schedule'
          )
        )
      case 'invalid':
        return translate(
          'auto.components.automations.automation.schedule.label.086a5a9fe2',
          'Invalid schedule'
        )
    }
  })
  return [...new Set(parts)].join(', ')
}

export function createAeroPhoneLists(deps: AeroPhoneListDeps) {
  const here = (place: AeroPhonePlace | null, projectId: string): boolean =>
    place === null || place.id === projectId

  function routines(place: AeroPhonePlace | null): AeroPhoneCard {
    const listed = deps.routines().filter(({ projectId }) => here(place, projectId))
    const project = placeName(place)
    if (listed.length === 0) {
      return {
        text: translate('aero.phone.noRoutines', 'No automations: {{project}}.', { project })
      }
    }
    const rows = listed.map((routine) => {
      const name = `${aeroPhoneLine(routine.name, 100)} [${aeroPhoneLine(routine.project, 60)}]`
      const schedule = aeroPhoneLine(scheduleText(routine, deps.language()), 120)
      const hasNext = routine.enabled && botAutomationWhenParts(routine)[0]?.kind === 'schedule'
      const next = !routine.enabled
        ? translate('aero.phone.routineOff', 'paused')
        : hasNext
          ? translate('aero.phone.routineNext', 'next {{when}}', {
              when: aeroPhoneWhen(routine.nextRunAt, deps.language())
            })
          : ''
      return `- ${[name, schedule, next].filter(Boolean).join(' · ')}`
    })
    return {
      text: listText(
        translate('aero.phone.routines', 'Automations: {{project}}. Send /run to start one.', {
          project
        }),
        rows
      )
    }
  }

  async function agents(place: AeroPhonePlace | null): Promise<AeroPhoneCard> {
    const open = (await deps.workspaces())
      .filter(({ repoId }) => here(place, repoId))
      .flatMap((workspace) => workspace.agents.map((agent) => ({ workspace, agent })))
    const project = placeName(place)
    const running = open.filter(({ agent }) => agent.state !== 'done')
    const idle = open.length - running.length
    const rows = running.map(({ workspace, agent }) => {
      const title = agent.conversationName ?? agent.displayName ?? agent.taskTitle ?? ''
      const parts = [
        aeroPhoneLine(formatAgentTypeLabel(agent.agentType), 40),
        `[${aeroPhoneLine(workspace.repo, 40)} / ${aeroPhoneLine(workspace.displayName, 60)}]`,
        agent.state === 'working'
          ? translate('aero.phone.agentWorking', 'working')
          : translate('aero.phone.agentWaiting', 'waiting for you'),
        // Quoted: agents name their own chats.
        title && `“${aeroPhoneLine(title, 100)}”`
      ]
      return `- ${parts.filter(Boolean).join(' · ')}`
    })
    const title =
      running.length > 0
        ? translate('aero.phone.agents', 'Agents at work: {{project}}', { project })
        : translate('aero.phone.noAgents', 'No agent is at work: {{project}}.', { project })
    const rest =
      idle > 0
        ? translate('aero.phone.agentsIdle', 'Open and finished: {{total}}', { total: idle })
        : ''
    return { text: [listText(title, rows), rest].filter(Boolean).join('\n') }
  }

  /** Shows the workspaces and offers the projects; `pick` keeps the one pressed. */
  async function workspaces(
    place: AeroPhonePlace | null,
    query: string,
    pick: (place: AeroPhonePlace | null) => Promise<void>
  ): Promise<AeroPhoneCard> {
    const wanted = query.toLowerCase()
    const places = deps.places()
    const offered = places
      .filter(({ id, name }) => id !== place?.id && name.toLowerCase().includes(wanted))
      .slice(0, MAX_PROJECT_BUTTONS)
    const listed = (await deps.workspaces()).filter(
      ({ repoId, botHome }) => !botHome && here(place, repoId)
    )
    const rows = listed.map((workspace) => {
      const running = workspace.agents.filter(({ state }) => state !== 'done').length
      const branch = workspace.branch.replace(/^refs\/heads\//, '')
      const parts = [
        `${aeroPhoneLine(workspace.displayName, 80)} [${aeroPhoneLine(workspace.repo, 60)}]`,
        branch && branch !== workspace.displayName ? aeroPhoneLine(branch, 80) : '',
        running > 0
          ? translate('aero.phone.workspaceAgents', 'agents at work: {{total}}', { total: running })
          : ''
      ]
      return `- ${parts.filter(Boolean).join(' · ')}`
    })
    const choose = (next: AeroPhonePlace | null) => async (): Promise<AeroPhoneCard> => {
      if (next && !deps.places().some(({ id }) => id === next.id)) {
        return { text: translate('aero.phone.projectGone', 'That project is no longer open.') }
      }
      await pick(next)
      return {
        text: translate(
          'aero.phone.projectNow',
          '/routines, /agents, /ask and /ws are now about: {{project}}',
          { project: placeName(next) }
        )
      }
    }
    const hint =
      wanted && offered.length === 0
        ? translate('aero.phone.noProject', 'No other project matches “{{query}}”.', {
            query: aeroPhoneLine(query, 60)
          })
        : places.length > MAX_PROJECT_BUTTONS
          ? translate('aero.phone.projectFilter', 'Send /ws with part of a name to find a project.')
          : ''
    return {
      text: [
        listText(
          translate('aero.phone.workspaces', 'Workspaces: {{project}}', {
            project: placeName(place)
          }),
          rows
        ),
        hint
      ]
        .filter(Boolean)
        .join('\n\n'),
      subject: 'project',
      ttlMs: PICK_TTL_MS,
      buttons: [
        ...(place
          ? [
              {
                label: translate('aero.phone.pickAll', 'All projects'),
                press: choose(null)
              }
            ]
          : []),
        ...offered.map((next) => ({ label: placeName(next), press: choose(next) }))
      ]
    }
  }

  return { routines, agents, workspaces }
}
