'use client'

import { crumbName, type Crumb } from '@/lib/zonasi/client/useDrillDown'

export function Breadcrumb({
  trail, onNavigate,
}: {
  trail: Crumb[]
  onNavigate: (crumb: Crumb | null) => void
}) {
  return (
    <nav
      aria-label="Navigasi wilayah"
      className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-md border border-border bg-card/90 px-2 py-1 text-[12px] backdrop-blur"
    >
      {/* The nation is rendered here rather than carried in the trail, so the
          crumb union stays exactly two cases and going home is null. */}
      <CrumbLink
        label="Indonesia"
        onClick={() => onNavigate(null)}
        last={trail.length === 0}
      />
      {trail.map((c, i) => (
        <span
          key={c.kind === 'island' ? `island:${c.code}` : `area:${c.area.code}`}
          className="flex items-center gap-1"
        >
          <span aria-hidden className="text-muted-foreground">
            /
          </span>
          <CrumbLink
            label={crumbName(c)}
            onClick={() => onNavigate(c)}
            last={i === trail.length - 1}
          />
        </span>
      ))}
    </nav>
  )
}

function CrumbLink({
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
