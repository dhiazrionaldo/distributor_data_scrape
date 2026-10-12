'use client'

import { MapContainer, TileLayer, CircleMarker, Tooltip } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { Selection } from '@/lib/zonasi/client/useZones'

/**
 * Street-level view. Currently disabled: MapModeToggle is commented out at
 * ZonasiScreen.tsx, so nothing renders this. It has NOT been brought in
 * line with the marker encoding ZonaMap uses: it still dashes on needsReview
 * rather than STATE_DASH and draws no origin dot. It shares ZonaMap's colour
 * tokens only; do not assume a marker here means what it means there.
 */
export default function PetaMap({
  markers, selection, onSelect,
}: {
  markers: Marker[]
  selection: Selection | null
  onSelect: (s: Selection) => void
}) {
  return (
    <MapContainer
      center={[-2.5, 118]}
      zoom={5}
      className="h-full w-full"
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {markers.map((m) => {
        const isCustomer = m.kind === 'customer'
        const color = isCustomer
          ? 'var(--color-marker-customer)'
          : 'var(--color-marker-prospect)'
        const isSelected = selection?.kind === 'marker' && selection.id === m.id

        return (
          <CircleMarker
            key={m.id}
            center={[m.lat, m.lng]}
            radius={isCustomer ? 6 : 4.5}
            pathOptions={{
              color: isSelected ? 'var(--color-primary)' : 'var(--color-marker-halo)',
              weight: 2,
              fillColor: color,
              fillOpacity: m.approximate ? 0 : 1,
              dashArray: m.needsReview ? '2 2' : undefined,
            }}
            eventHandlers={{ click: () => onSelect({ kind: 'marker', id: m.id }) }}
          >
            <Tooltip>{m.name}</Tooltip>
          </CircleMarker>
        )
      })}
    </MapContainer>
  )
}
