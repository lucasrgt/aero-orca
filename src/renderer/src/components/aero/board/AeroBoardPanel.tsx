import { AeroAutonomyStrip } from './AeroAutonomyStrip'
import { AeroKnowledgeReturnsView } from '../knowledge-returns/AeroKnowledgeReturnsView'
import { useEffect, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { AeroBoardCards } from './AeroBoardCards'
import { useAeroBoard } from './use-aero-board'
import { AeroBoardEditor } from './AeroBoardEditor'
import { AeroDecisionInbox } from './AeroDecisionInbox'
import { AeroKnowledgeTab } from '../knowledge/AeroKnowledgeTab'
import { AeroRadarTab } from '../radar/AeroRadarTab'
import { useAeroDecisionInbox } from './aero-decision-inbox-store'
import { aeroDecisionBadgeLabel } from './use-aero-board-badge'
import { AeroInboxBell } from '../inbox/AeroInboxBell'

export default function AeroBoardPanel(): React.JSX.Element {
  const t = useTranslate()
  const activeWorktree = useActiveWorktree()
  const repo = useAppStoreKey('repos', (repos) =>
    activeWorktree
      ? (repos.find((candidate) =>
          repoMatchesHostIdentity(
            candidate,
            activeWorktree.repoId,
            activeWorktree.hostId ?? 'local'
          )
        ) ?? null)
      : null
  )
  const local = repo ? getRepoExecutionHostId(repo) === 'local' : false
  const projectPath = local ? (repo?.path ?? null) : null
  const { snapshot, loading, error, refresh } = useAeroBoard(projectPath)
  const decisions = useAeroDecisionInbox(projectPath)
  const reloadDecisions = decisions.reload
  const badge = decisions.inbox?.badge ?? 0
  // Board changes settle deliveries and questions, so they refresh the inbox and its badge.
  useEffect(() => {
    if (snapshot) {
      void reloadDecisions()
    }
  }, [snapshot, reloadDecisions])
  const [selection, setSelection] = useState<{ root: string; stem: string } | null>(null)
  const [tab, setTab] = useState('boards')
  const [refreshRequest, setRefreshRequest] = useState(0)
  // Agents read and write the notes of the checkout they run in, not of the primary one.
  const knowledgePath = activeWorktree?.path ?? projectPath
  const selected =
    snapshot?.boards.find(
      (board) =>
        selection !== null && selection.root === snapshot.root && board.stem === selection.stem
    ) ?? snapshot?.boards[0]

  if (!repo || !local || !projectPath) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {!repo
          ? t('aero.kanban.chooseProject', 'Select a project to see its boards.')
          : t('aero.kanban.localOnly', 'Aero boards are currently available for local projects.')}
      </p>
    )
  }
  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground"
      data-aero-board-panel=""
    >
      <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 overflow-hidden">
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="mr-auto text-sm font-medium">{t('aero.kanban.title', 'Aero boards')}</h2>
            <AeroInboxBell path={projectPath} />
            <Button
              variant="ghost"
              size="sm"
              disabled={loading && tab !== 'knowledge' && tab !== 'radar'}
              onClick={() => {
                if (tab === 'knowledge' || tab === 'radar') {
                  setRefreshRequest((count) => count + 1)
                  return
                }
                void refresh()
              }}
            >
              {t('aero.kanban.refresh', 'Refresh')}
            </Button>
          </div>
          <TabsList
            size="sm"
            className="w-full flex-wrap group-data-[orientation=horizontal]/tabs:h-auto *:h-6"
          >
            <TabsTrigger value="boards">{t('aero.kanban.boardsTab', 'Boards')}</TabsTrigger>
            <TabsTrigger value="autonomy">
              {t('aero.decisions.tab', 'Autonomy')}
              {badge > 0 && (
                <>
                  <Badge variant="secondary" aria-hidden="true">
                    {badge}
                  </Badge>
                  <span className="sr-only">{aeroDecisionBadgeLabel(t, badge)}</span>
                </>
              )}
            </TabsTrigger>
            <TabsTrigger value="knowledge">{t('aero.knowledge.tab', 'Knowledge')}</TabsTrigger>
            <TabsTrigger value="radar">{t('aero.radar.tab', 'Radar')}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="boards" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="space-y-2 border-b border-border p-3">
            <p className="text-xs text-muted-foreground">
              {t(
                'aero.kanban.liveEditing',
                'Changes are saved to your Aero boards and refresh automatically.'
              )}
            </p>
            {snapshot && (
              <AeroBoardEditor
                key={`${snapshot.root}:${selected?.stem ?? ''}`}
                path={snapshot.root}
                board={selected}
                onChanged={refresh}
              />
            )}
            {selected && snapshot && (
              <Select
                value={selected.stem}
                onValueChange={(stem) => setSelection({ root: snapshot.root, stem })}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label={t('aero.kanban.selectBoard', 'Select board')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {snapshot.boards.map((board) => (
                    <SelectItem key={board.stem} value={board.stem}>
                      {board.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {error && (
            <p role="alert" className="break-words p-3 text-sm text-destructive">
              {t('aero.kanban.loadError', 'Could not load boards: {{error}}', { error })}
            </p>
          )}
          {snapshot && snapshot.skipped.length > 0 && (
            <p role="status" className="break-words p-3 text-xs text-muted-foreground">
              {t('aero.kanban.skipped', 'Unreadable boards: {{boards}}', {
                boards: snapshot.skipped.join(', ')
              })}
            </p>
          )}
          {loading && !snapshot && (
            <p role="status" className="p-4 text-sm text-muted-foreground">
              {t('aero.kanban.loading', 'Loading boards…')}
            </p>
          )}
          {!loading && !error && snapshot?.boards.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">
              {t('aero.kanban.empty', 'No Aero boards in this project yet.')}
            </p>
          )}
          {selected && snapshot && (
            <AeroBoardCards
              key={`${snapshot.root}:${selected.stem}`}
              board={selected}
              path={snapshot.root}
              onChanged={refresh}
            />
          )}
        </TabsContent>
        <TabsContent value="autonomy" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scrollbar-sleek">
            {snapshot && <AeroAutonomyStrip key={snapshot.root} path={snapshot.root} />}
            <AeroDecisionInbox path={projectPath} decisions={decisions} />
            {snapshot && (
              <AeroKnowledgeReturnsView key={`returns:${snapshot.root}`} path={snapshot.root} />
            )}
          </div>
        </TabsContent>
        <TabsContent value="knowledge" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {knowledgePath && (
            <AeroKnowledgeTab
              key={knowledgePath}
              path={knowledgePath}
              refreshRequest={refreshRequest}
            />
          )}
        </TabsContent>
        <TabsContent value="radar" className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <AeroRadarTab refreshRequest={refreshRequest} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
