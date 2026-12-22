import { useCallback, useEffect, useState } from 'react'
import type { AeroRadarState } from '../../../../../shared/aero/radar/aero-radar-panel'
import { useAeroKnowledgeAction } from '../knowledge/use-aero-knowledge-action'
import { useAeroKnowledgeLoad } from '../knowledge/use-aero-knowledge-load'

export type AeroRadarControls = {
  state: AeroRadarState | undefined
  error: string | null
  busy: boolean
  /** Moves whenever the Radar changed, for what is loaded apart from the state. */
  version: number
  /** Runs one change, then reads the state again; true when it went through. */
  act: (change: () => Promise<unknown>) => Promise<boolean>
}

const load = () => window.api.aeroRadar.get()

export function useAeroRadar(refreshRequest: number): AeroRadarControls {
  const [changes, setChanges] = useState(0)
  useEffect(() => window.api.aeroRadar.onChanged(() => setChanges((count) => count + 1)), [])
  const version = refreshRequest + changes
  const { value, error: loadError } = useAeroKnowledgeLoad('radar', version, load)
  const { busy, error, run } = useAeroKnowledgeAction()
  const act = useCallback(
    async (change: () => Promise<unknown>) => {
      const done = await run(change)
      setChanges((count) => count + 1)
      return done
    },
    [run]
  )
  return { state: value, error: error ?? loadError ?? null, busy, version, act }
}
