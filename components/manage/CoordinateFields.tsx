'use client'

import { useState } from 'react'
import { ClipboardPaste, ExternalLink, MapPin } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { parseCoordinates } from '@/lib/zonasi/manage/coordinates'

/**
 * A comma typed as the decimal mark (the Indonesian habit) becomes a dot, so
 * the server reads the same number the operator sees. Plain text rather than
 * type=number: number inputs render in the browser locale, showing -6,2 for a
 * stored -6.2 and inviting a wrong correction.
 */
function decimal(raw: string): string {
  return raw.replace(',', '.')
}

/**
 * Latitude and longitude, plus a paste box that fills both at once.
 *
 * Nobody types coordinates by hand: they right-click a spot in Google Maps and
 * copy "-6.2001, 106.8166". The paste box takes exactly that (or a maps URL),
 * and the "check" link opens what was entered so a swapped pair is caught
 * before it is saved.
 */
export function CoordinateFields({
  lat: initialLat, lng: initialLng, required, hint,
}: {
  lat: number | null
  lng: number | null
  required: boolean
  hint: string
}) {
  const [lat, setLat] = useState(initialLat === null ? '' : String(initialLat))
  const [lng, setLng] = useState(initialLng === null ? '' : String(initialLng))
  const [paste, setPaste] = useState('')
  const [pasteError, setPasteError] = useState(false)

  function onPaste(text: string) {
    setPaste(text)
    if (!text.trim()) { setPasteError(false); return }
    const parsed = parseCoordinates(text)
    setPasteError(!parsed)
    if (parsed) {
      setLat(String(parsed.lat))
      setLng(String(parsed.lng))
    }
  }

  const complete = lat.trim() !== '' && lng.trim() !== ''
  const mapsHref = complete
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`
    : null

  return (
    <fieldset className="space-y-3 rounded-lg border bg-muted/40 p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
        <MapPin className="size-4 text-primary" aria-hidden />
        Lokasi{required && <span className="text-destructive"> *</span>}
      </legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}

      <div className="space-y-1.5">
        <Label htmlFor="coord-paste" className="text-xs font-normal text-muted-foreground">
          Tempel koordinat
        </Label>
        <div className="relative">
          <ClipboardPaste className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            id="coord-paste"
            value={paste}
            onChange={(e) => onPaste(e.target.value)}
            placeholder="-6.200123, 106.816654"
            className="pl-8"
            aria-invalid={pasteError || undefined}
            aria-describedby="coord-paste-help"
          />
        </div>
        <p id="coord-paste-help" className={pasteError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
          {pasteError
            ? 'Format koordinat tidak valid.'
            : 'Contoh: -6.2001, 106.8166'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="lat">Latitude</Label>
          <Input
            id="lat" name="lat" type="text" inputMode="decimal" autoComplete="off"
            value={lat} onChange={(e) => setLat(decimal(e.target.value))}
            placeholder="-6.2001" required={required}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="lng">Longitude</Label>
          <Input
            id="lng" name="lng" type="text" inputMode="decimal" autoComplete="off"
            value={lng} onChange={(e) => setLng(decimal(e.target.value))}
            placeholder="106.8166" required={required}
          />
        </div>
      </div>

      {mapsHref && (
        <a
          href={mapsHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
        >
          Lihat di Google Maps
          <ExternalLink className="size-3" aria-hidden />
        </a>
      )}
    </fieldset>
  )
}
