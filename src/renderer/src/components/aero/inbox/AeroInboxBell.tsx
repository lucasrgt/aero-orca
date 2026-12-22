import { useState } from 'react'
import { Bell, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import {
  AERO_INBOX_SET_ASIDE_KIND,
  type AeroInboxNote
} from '../../../../../shared/aero/aero-inbox'
import { ackAeroInbox, useAeroInbox } from './aero-inbox-store'

function InboxNote(props: {
  note: AeroInboxNote
  now: number
  onRead: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { note } = props
  const [open, setOpen] = useState(false)
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => {
          setOpen(!open)
          if (!note.read) {
            props.onRead()
          }
        }}
      >
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block text-sm',
              open ? 'whitespace-pre-wrap break-words' : 'truncate',
              note.read ? 'text-muted-foreground' : 'font-medium'
            )}
          >
            {note.read ? null : (
              <span className="sr-only">{t('aero.inbox.unread', 'Unread')}: </span>
            )}
            {note.kind === AERO_INBOX_SET_ASIDE_KIND
              ? t('aero.inbox.setAside', 'Earlier notes could not be read and were set aside')
              : note.summary}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {note.source}
            {` · ${formatUiRelativeTime(Math.min(0, note.at - props.now))}`}
            {note.count > 1
              ? ` · ${t('aero.inbox.times', '{{count}} times', { count: note.count })}`
              : ''}
            {note.priority === 'high' ? ` · ${t('aero.inbox.high', 'important')}` : ''}
          </span>
          {/* Agents and routines write this: plain text only, never markdown or links. */}
          {open && note.body ? (
            <span className="mt-1 block text-xs whitespace-pre-wrap break-words">{note.body}</span>
          ) : null}
        </span>
        <ChevronRight
          aria-hidden
          className={cn(
            'mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
            open && 'rotate-90'
          )}
        />
      </button>
    </li>
  )
}

/** The popover's content: every note, newest first. */
export function AeroInboxList(props: {
  notes: readonly AeroInboxNote[]
  unreadable: boolean
  now: number
  onRead: (ids: string[] | 'all') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex max-h-96 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border pr-1 pl-3">
        <h3 className="text-sm font-medium">{t('aero.inbox.title', 'Notes from agents')}</h3>
        {props.notes.some((note) => !note.read) ? (
          <Button variant="ghost" size="xs" onClick={() => props.onRead('all')}>
            {t('aero.inbox.readAll', 'Mark all read')}
          </Button>
        ) : null}
      </div>
      {props.unreadable ? (
        <p role="alert" className="p-3 text-xs text-destructive">
          {t(
            'aero.inbox.unreadable',
            'The notes of this project cannot be read. Their file is kept as it is.'
          )}
        </p>
      ) : props.notes.length === 0 ? (
        <p className="p-3 text-xs text-muted-foreground">
          {t(
            'aero.inbox.empty',
            'Nothing here yet. Agents and routines leave notes about this project here.'
          )}
        </p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto scrollbar-sleek">
          {props.notes.map((note) => (
            <InboxNote
              key={note.id}
              note={note}
              now={props.now}
              onRead={() => props.onRead([note.id])}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

/** Fork: the project's inbox, one click from the Aero boards panel. */
export function AeroInboxBell({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate()
  const { notes, unreadable } = useAeroInbox(path)
  const [open, setOpen] = useState(false)
  const now = useNow(60_000, open)
  const unread = notes.filter((note) => !note.read).length
  const label = unreadable
    ? t('aero.inbox.bellUnreadable', 'Notes from agents cannot be read')
    : unread > 0
      ? t('aero.inbox.bell', 'Notes from agents, {{count}} unread', { count: unread })
      : t('aero.inbox.title', 'Notes from agents')
  const markRead = async (ids: string[] | 'all'): Promise<void> => {
    if (!(await ackAeroInbox(path, ids))) {
      toast.error(t('aero.inbox.readFailed', 'The notes could not be marked read. Try again.'))
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={label}>
              <Bell className="size-4" />
              {unreadable ? (
                <Badge variant="destructive" aria-hidden="true">
                  !
                </Badge>
              ) : unread > 0 ? (
                <Badge variant="secondary" aria-hidden="true">
                  {unread}
                </Badge>
              ) : null}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {label}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" tone="panel" className="w-80 max-w-[calc(100vw-1rem)]">
        <AeroInboxList notes={notes} unreadable={unreadable} now={now} onRead={markRead} />
      </PopoverContent>
    </Popover>
  )
}
