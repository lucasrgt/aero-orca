import { useCallback, useEffect, useState } from 'react'
import type { AeroCuratorState } from '../../../../../shared/aero/aero-curator'
import { useAeroKnowledgeAction } from './use-aero-knowledge-action'
import { useAeroKnowledgeLoad } from './use-aero-knowledge-load'

export type AeroCuratorControls = {
  state: AeroCuratorState | undefined
  error: string | null
  busy: boolean
  /** Runs one change and shows the state it answers with; true when it went through. */
  act: (change: () => Promise<AeroCuratorState>) => Promise<boolean>
}

/** The curator of one workspace, reread when the notes or a background look change it. */
export function useAeroCurator(path: string, version: number): AeroCuratorControls {
  const [changes, setChanges] = useState(0)
  useEffect(
    () => window.api.aeroKnowledge.onCuratorChanged(() => setChanges((count) => count + 1)),
    []
  )
  const { value, error: loadError } = useAeroKnowledgeLoad(
    path,
    version + changes,
    useCallback(() => window.api.aeroKnowledge.curator({ path }), [path])
  )
  const { busy, error, run } = useAeroKnowledgeAction()
  const act = useCallback(
    async (change: () => Promise<AeroCuratorState>) => {
      const done = await run(change)
      setChanges((count) => count + 1)
      return done
    },
    [run]
  )
  return { state: value, error: error ?? loadError ?? null, busy, act }
}
