import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type StatTone = 'neutral' | 'good' | 'warn' | 'bad' | 'prospect'

const TONE: Record<StatTone, string> = {
  neutral: 'var(--muted-foreground)',
  good: 'var(--primary)',
  warn: 'var(--warning)',
  bad: 'var(--error)',
  prospect: 'var(--marker-prospect)',
}

const nf = new Intl.NumberFormat('id-ID')

export interface StatCardProps {
  label: string
  value: number
  hint: string
  icon: LucideIcon
  tone?: StatTone
  /** Share of a whole, 0–100, drawn as a thin bar under the number. */
  percent?: number
  /** When set, the card is a filter: clicking it narrows the table. */
  href?: string
  active?: boolean
}

/**
 * One number, what it means, and — when it is actionable — a click that shows
 * exactly the rows behind it.
 */
export function StatCard({
  label, value, hint, icon: Icon, tone = 'neutral', percent, href, active = false,
}: StatCardProps) {
  const color = TONE[tone]

  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-muted-foreground">{label}</span>
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-md"
          style={{ color, background: `color-mix(in oklch, ${color} 12%, transparent)` }}
        >
          <Icon className="size-4" aria-hidden />
        </span>
      </div>
      <div className="mt-2 font-heading text-2xl font-semibold tabular-nums tracking-tight">
        {nf.format(value)}
      </div>
      {percent !== undefined && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${Math.min(100, Math.max(0, percent))}%`, background: color }}
          />
        </div>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </>
  )

  const shell = cn(
    'block rounded-xl bg-card p-4 text-card-foreground ring-1 ring-foreground/10 transition',
    href && (value > 0 || active) && 'hover:-translate-y-0.5 hover:shadow-md hover:ring-foreground/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    active && 'ring-2',
  )

  // A filter onto nothing is a dead end, unless it is the one already applied
  // (then the click is how you get back out).
  if (!href || (value === 0 && !active)) return <div className={shell}>{body}</div>

  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? 'true' : undefined}
      className={shell}
      style={active ? { ['--tw-ring-color' as string]: color } : undefined}
    >
      {body}
    </Link>
  )
}
