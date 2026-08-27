'use client'

import type { Area } from '@/lib/zonasi/types'

export function Breadcrumb({
  trail, onNavigate,
}: {
  trail: Area[]
  onNavigate: (area: Area | null) => void
}) {
  return (
    <nav
      aria-label="Navigasi wilayah"
      className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-md border border-border bg-card/90 px-2 py-1 text-[12px] backdrop-blur"
    >
      <Crumb
        label="Indonesia"
        onClick={() => onNavigate(null)}
        last={trail.length === 0}
      />
      {trail.map((a, i) => (
        <span key={a.code} className="flex items-center gap-1">
          <span aria-hidden className="text-muted-foreground">
            /
          </span>
          <Crumb
            label={a.name}
            onClick={() => onNavigate(a)}
            last={i === trail.length - 1}
          />
        </span>
      ))}
    </nav>
  )
}

function Crumb({
  label, onClick, last,
}: { label: string; onClick: () => void; last: boolean }) {
  // The last crumb is text, not a button: clicking where you already are does
  // nothing, and rendering it as a control implies otherwise.
  if (last) {
    return (
      <span aria-current="page" className="font-medium">
        {label}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-6 rounded px-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      {label}
    </button>
  )
}
