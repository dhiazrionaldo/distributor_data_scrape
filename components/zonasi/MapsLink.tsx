'use client'

import { MapPin } from 'lucide-react'
import { googleMapsUrl } from '@/lib/zonasi/client/mapsUrl'

interface Target {
  name: string
  lat: number
  lng: number
  placeId: string | null
}

/**
 * Opens the place in Google Maps.
 *
 * `compact` is the icon-only form used inside lists, where a full-width button
 * on every row would outweigh the row itself. Both forms carry the same
 * accessible name, because an icon alone tells a screen reader nothing.
 */
export function MapsLink({
  target, compact = false,
}: { target: Target; compact?: boolean }) {
  const label = `Buka ${target.name} di Google Maps`

  if (compact) {
    return (
      <a
        href={googleMapsUrl(target)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        title="Buka di Google Maps"
        // Stops the click from also selecting the row it sits in.
        onClick={(e) => e.stopPropagation()}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        <MapPin aria-hidden className="h-4 w-4" />
      </a>
    )
  }

  return (
    <a
      href={googleMapsUrl(target)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      style={{ background: 'var(--color-primary)' }}
    >
      <MapPin aria-hidden className="h-4 w-4" />
      Google Maps
    </a>
  )
}
