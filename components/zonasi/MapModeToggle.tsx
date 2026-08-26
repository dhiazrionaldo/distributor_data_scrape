'use client'

export type MapMode = 'zona' | 'peta'

export function MapModeToggle({
  mode, onChange,
}: { mode: MapMode; onChange: (m: MapMode) => void }) {
  return (
    <div className="absolute bottom-3 left-3 z-[500] flex h-8 items-center rounded-md border border-border bg-card p-0.5 shadow-sm">
      {(['zona', 'peta'] as const).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onChange(m)}
          aria-pressed={mode === m}
          className={
            mode === m
              ? 'h-7 rounded px-3 text-xs font-medium capitalize'
              : 'h-7 rounded px-3 text-xs capitalize text-muted-foreground hover:bg-muted'
          }
          style={mode === m ? { background: 'var(--color-background)' } : undefined}
        >
          {m}
        </button>
      ))}
    </div>
  )
}
