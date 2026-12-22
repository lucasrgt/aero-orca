import { useEffect, useState } from 'react'
import type React from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsRow } from '../../settings/form-controls/SettingsFormControls'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import type {
  AeroClaudeDesktopFailure,
  AeroClaudeDesktopResult,
  AeroClaudeDesktopState
} from '../../../../../shared/aero/aero-claude-desktop'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { AERO_CLAUDE_DESKTOP_ANCHOR } from './aero-claude-desktop-search'

function failureText(
  failure: AeroClaudeDesktopFailure,
  state: AeroClaudeDesktopState,
  t: Translate
): string {
  switch (failure) {
    case 'not-installed':
      return t('aero.claudeDesktop.notInstalled', 'Claude Desktop was not found on this computer.')
    case 'no-launcher':
      return t(
        'aero.claudeDesktop.noLauncher',
        'This build has no command line launcher for Claude Desktop to start.'
      )
    case 'busy':
      return t(
        'aero.claudeDesktop.busy',
        'Claude Desktop kept saving its settings meanwhile. Try again.'
      )
    case 'malformed':
      return t(
        'aero.claudeDesktop.malformed',
        '{{file}} is not valid JSON, so Aero left it alone. Fix it, then try again.',
        { file: state.malformedFile ?? 'claude_desktop_config.json' }
      )
  }
}

/** Settings > General: registers a project's knowledge server in the Claude Desktop app. */
export function AeroClaudeDesktopGroup(): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<AeroClaudeDesktopState | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const repos = useAppStoreKey('repos')
  const activeWorktree = useActiveWorktree()
  useEffect(() => {
    let live = true
    void window.api.aeroClaudeDesktop
      .get()
      .then((saved) => live && setState(saved))
      .catch(() => live && setUnreadable(true))
    return () => {
      live = false
    }
  }, [])

  const projects = repos.filter((repo) => getRepoExecutionHostId(repo) === 'local')
  const linkedProject = projects.find((repo) => repo.id === state?.repoId)
  const selected =
    projects.find((repo) => repo.id === chosen) ??
    linkedProject ??
    projects.find((repo) => repo.id === activeWorktree?.repoId) ??
    projects[0]
  const upToDate = state?.current === true && selected?.id === linkedProject?.id
  const linkedName = linkedProject?.displayName ?? state?.projectPath ?? ''

  const run = async (
    change: () => Promise<AeroClaudeDesktopResult>,
    done: string
  ): Promise<void> => {
    setBusy(true)
    try {
      const { state: next, failure } = await change()
      setState(next)
      if (failure) {
        toast.error(failureText(failure, next, t))
      } else {
        toast.success(done, {
          description: t('aero.claudeDesktop.restart', 'Restart Claude Desktop to apply it.')
        })
      }
    } catch (error) {
      toast.error(t('aero.claudeDesktop.failed', 'Could not change Claude Desktop'), {
        description: error instanceof Error ? error.message : String(error)
      })
    }
    setBusy(false)
  }

  const description = (): string => {
    if (unreadable) {
      return t('aero.claudeDesktop.unreadable', 'Claude Desktop’s settings could not be read.')
    }
    if (!state) {
      return t('aero.claudeDesktop.checking', 'Looking for Claude Desktop…')
    }
    if (!state.installed) {
      return failureText('not-installed', state, t)
    }
    if (state.malformedFile) {
      return failureText('malformed', state, t)
    }
    if (state.linked && !state.current) {
      return t(
        'aero.claudeDesktop.older',
        'The connection was made by another build. Reconnect to refresh it.'
      )
    }
    const access = t(
      'aero.claudeDesktop.description',
      'Claude Desktop can read and change this project’s knowledge, boards and lessons.'
    )
    return state.blocksUpdates
      ? `${access} ${t(
          'aero.claudeDesktop.quitBeforeUpdate',
          'Quit it before updating Aero, since it keeps Aero’s files open.'
        )}`
      : access
  }

  return (
    <SettingsGroup
      id={AERO_CLAUDE_DESKTOP_ANCHOR}
      title={t('aero.claudeDesktop.title', 'Claude Desktop')}
    >
      {state?.installed && projects.length > 0 ? (
        <SettingsRow
          label={t('aero.claudeDesktop.project', 'Project')}
          description={
            selected && state.storeCopyRiskRepoIds?.includes(selected.id)
              ? t(
                  'aero.claudeDesktop.storeCopyRisk',
                  'This project’s knowledge is inside AppData, where Windows may give Claude Desktop a private copy. What it saves there may not appear in Aero.'
                )
              : undefined
          }
          control={
            <Select value={selected?.id ?? ''} disabled={busy} onValueChange={setChosen}>
              <SelectTrigger
                size="sm"
                className="w-52 max-w-full"
                aria-label={t('aero.claudeDesktop.project', 'Project')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projects.map((repo) => (
                  <SelectItem key={repo.id} value={repo.id}>
                    {repo.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      ) : null}
      <SettingsRow
        label={
          state?.linked
            ? t('aero.claudeDesktop.connectedTo', 'Connected to {{project}}', {
                project: linkedName
              })
            : t('aero.claudeDesktop.notConnected', 'Not connected')
        }
        description={description()}
        control={
          <div className="flex items-center gap-2">
            {state?.linked ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(
                    () => window.api.aeroClaudeDesktop.unlink(),
                    t('aero.claudeDesktop.disconnected', 'Disconnected from Claude Desktop')
                  )
                }
              >
                {t('aero.claudeDesktop.disconnect', 'Disconnect')}
              </Button>
            ) : null}
            {selected && !upToDate ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !state?.installed || state.malformedFile !== undefined}
                onClick={() =>
                  void run(
                    () => window.api.aeroClaudeDesktop.link(selected.path),
                    t('aero.claudeDesktop.connected', 'Claude Desktop connected to {{project}}', {
                      project: selected.displayName
                    })
                  )
                }
              >
                {state?.linked
                  ? t('aero.claudeDesktop.reconnect', 'Reconnect')
                  : t('aero.claudeDesktop.connect', 'Connect')}
              </Button>
            ) : null}
          </div>
        }
      />
    </SettingsGroup>
  )
}
