import React from 'react'
import { PixelSpinner } from '@/components/ui/PixelSpinner'
import { cn } from '@/lib/class-names'

const PRESET_SIZE_CLASS: Record<number, string> = {
  7: 'size-[7px]',
  8: 'size-2',
  10: 'size-2.5',
  12: 'size-3'
}

/** Fork: the agent "working" mark is the stepped 3x3 pixel ring; callers pick only the diameter. */
export const AgentWorkingSpinner = React.memo(function AgentWorkingSpinner({
  size,
  className,
  ringClassName
}: {
  /** Outer diameter in px at the default UI size. Omit to size via className (e.g. inset ring). */
  size?: number
  /** Positions the spinner. */
  className?: string
  /** Extra ring styles, on the same element here. */
  ringClassName?: string
}): React.JSX.Element {
  const presetSize = size === undefined ? undefined : PRESET_SIZE_CLASS[size]
  return (
    <PixelSpinner
      tone="working"
      data-agent-spinner=""
      style={
        size !== undefined && presetSize === undefined ? { width: size, height: size } : undefined
      }
      className={cn(presetSize, className, ringClassName)}
    />
  )
})
