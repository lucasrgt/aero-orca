import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type {
  AeroKnowledgeFilter,
  AeroKnowledgeList
} from '../../../../../shared/aero/aero-knowledge-panel'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import { useSourceControlWatchConsumer } from '../../editor/external-changes/watching/source-control-watch-consumers'
import { describeAeroKnowledgeError } from './use-aero-knowledge-action'

const TYPING_DELAY_MS = 150
const FILE_CHANGE_DELAY_MS = 500
const NO_FILTER: AeroKnowledgeFilter = {
  q: '',
  type: '',
  tag: '',
  cell: '',
  state: 'all',
  sort: 'relevance'
}

function touchesKnowledge(path: string | undefined): boolean {
  const normalized = path?.replaceAll('\\', '/')
  return Boolean(normalized?.includes('/.aerofortress') || normalized?.includes('/.nya'))
}

/** The filtered list of one store. Files are re-checked on open, on their changes and on `refresh`. */
export function useAeroKnowledge(path: string, refreshRequest: number) {
  const key = useId()
  const epoch = useRef(0)
  const filterRef = useRef(NO_FILTER)
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [filter, setFilter] = useState(NO_FILTER)
  const [list, setList] = useState<AeroKnowledgeList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const root = list?.root ?? path

  const load = useCallback(
    async (refresh: boolean) => {
      const request = ++epoch.current
      try {
        const next = await window.api.aeroKnowledge.list({
          path,
          filter: filterRef.current,
          refresh
        })
        if (request === epoch.current) {
          setList(next)
          setError(null)
        }
      } catch (reason) {
        if (request === epoch.current) {
          setError(describeAeroKnowledgeError(reason))
        }
      }
      if (refresh) {
        setVersion((current) => current + 1)
      }
    },
    [path]
  )
  const refresh = useCallback(() => load(true), [load])

  const changeFilter = useCallback(
    (change: Partial<AeroKnowledgeFilter>) => {
      const next = { ...filterRef.current, ...change }
      filterRef.current = next
      setFilter(next)
      clearTimeout(typing.current)
      typing.current = setTimeout(
        () => {
          void load(false)
        },
        'q' in change ? TYPING_DELAY_MS : 0
      )
    },
    [load]
  )

  useSourceControlWatchConsumer(
    `aero-knowledge:${key}`,
    {
      worktreeId: `aero-knowledge:${key}`,
      worktreePath: root,
      connectionId: undefined,
      runtimeEnvironmentId: null
    },
    refresh
  )

  useEffect(() => {
    void refresh()
    return () => {
      epoch.current += 1
      clearTimeout(typing.current)
    }
  }, [refresh, refreshRequest])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = window.api.fs.onFsChanged((event) => {
      if (
        event.connectionId ||
        normalizeRuntimePathForComparison(event.worktreePath) !==
          normalizeRuntimePathForComparison(root)
      ) {
        return
      }
      const relevant =
        event.resync ||
        event.events.some(
          (change) =>
            change.kind === 'overflow' ||
            touchesKnowledge(change.absolutePath) ||
            touchesKnowledge(change.oldAbsolutePath)
        )
      if (relevant) {
        clearTimeout(timer)
        timer = setTimeout(() => {
          void refresh()
        }, FILE_CHANGE_DELAY_MS)
      }
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [root, refresh])

  return { filter, changeFilter, list, error, version, refresh }
}
