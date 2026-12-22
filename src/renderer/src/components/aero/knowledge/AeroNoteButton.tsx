import type { ReactNode } from 'react'

/** A full-width row that opens a note. */
export function AeroNoteButton({
  onClick,
  children
}: {
  onClick: () => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full flex-col items-start gap-1 rounded-md px-2 py-1.5 text-left text-sm break-words outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {children}
    </button>
  )
}
