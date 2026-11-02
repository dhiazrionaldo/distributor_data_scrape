'use client'

import { MapsLink } from './MapsLink'
import { ProspectScore } from './ProspectScore'
import type { Marker, AreaSummary } from '@/lib/zonasi/query/summarize'
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import type { Area } from '@/lib/zonasi/types'
import { ORIGIN_LABEL } from '@/lib/zonasi/origin'
import { STATE_LABEL } from '@/lib/zonasi/matchState'

const nf = new Intl.NumberFormat('id-ID')
const rf = new Intl.NumberFormat('id-ID', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

export function DetailPanel({
  marker, area, areaMarkers, onSelectMarker, onDrill,
}: {
  marker: Marker | null
  area: AreaSummary | null
  areaMarkers: Marker[]
  onSelectMarker: (id: string) => void
  onDrill: (area: Area | null) => void
}) {
  // No empty state: the pane only mounts once there is something to show, so
  // the caller has already decided which of these two branches applies.
  // See detailPaneState in lib/zonasi/client/detailPane.ts.
  if (marker) return <MarkerDetail marker={marker} />
  if (area) {
    return (
      <AreaDetail
        area={area}
        markers={areaMarkers}
        onSelectMarker={onSelectMarker}
        onDrill={onDrill}
      />
    )
  }
  return null
}

function Field({
  label, value, mono = false,
}: { label: string; value: string | null; mono?: boolean }) {
  // Missing fields are omitted entirely. The source file has 316 null phone
  // numbers; a column of dashes reads as broken.
  if (!value) return null
  return (
    <div className="mb-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className={mono ? 'font-mono text-[13px]' : 'text-[13px]'}>{value}</div>
    </div>
  )
}

/** "Kota Bandung, Jawa Barat" — the administrative chain, from the index. */
function regionLabel(marker: Marker): string | null {
  const parts = [marker.kecCode, marker.kabCode]
    .map((c) => (c ? areaByCode(c)?.name ?? null : null))
    .filter(Boolean) as string[]
  if (parts.length === 0) return null
  return marker.located === 'nearest'
    ? `${parts.join(', ')} (perkiraan wilayah terdekat)`
    : parts.join(', ')
}

function MarkerDetail({ marker }: { marker: Marker }) {
  const isCustomer = marker.kind === 'customer'
  const color = isCustomer
    ? 'var(--color-marker-customer)'
    : 'var(--color-marker-prospect)'

  return (
    <div>
      <h2 className="mb-2 text-base font-semibold leading-snug">{marker.name}</h2>

      <span
        className="mb-4 inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium"
        style={{
          background: `color-mix(in oklch, ${color} 12%, transparent)`,
          color,
        }}
      >
        {isCustomer ? 'Customer MG' : 'Prospek'}
      </span>

      <div className="mb-3">
        <p className="text-[12px] text-muted-foreground">
          {ORIGIN_LABEL[marker.origin]}
          {marker.placeId !== null && marker.origin !== 'scrape' && (
            <> · juga ditemukan melalui scraping</>
          )}
          {/* `!== null`, not truthiness: 0 m is a real distance for a
              co-located place and customer, and a truthy test would hide
              exactly the closest, most certain matches. */}
          {marker.matchMetres !== null && (
            <> · dicocokkan dengan hasil scraping, {Math.round(marker.matchMetres)} m</>
          )}
        </p>
        {/* The match state describes a place-to-customer match, so a
            customer with no scraped place has no match to report. */}
        {marker.placeId !== null && (
          <p className="text-[12px] text-muted-foreground">{STATE_LABEL[marker.state]}</p>
        )}
      </div>

      {/* Prospects only: a customer card is about the customer, and there is
          no scrape row behind it to judge. Kept apart from the keyword guess
          in the "Perkiraan sistem" field below — two sources, never merged. */}
      {!isCustomer && <ProspectScore score={marker.score} />}
      {!isCustomer && marker.visitVerdict === 'layak' && marker.visitReason && (
        <p className="mb-4 text-[11px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Dinilai layak dikunjungi.</span>{' '}
          {marker.visitReason}
        </p>
      )}

      {marker.needsReview && (
        <p className="mb-3 text-[11px]" style={{ color: 'var(--color-warning)' }}>
          Kecocokan belum dikonfirmasi.
        </p>
      )}

      {marker.approximate && (
        <p className="mb-3 text-[11px]" style={{ color: 'var(--color-warning)' }}>
          Lokasi perkiraan (pusat kota).
        </p>
      )}

      {marker.located === 'none' && (
        <p className="mb-3 text-[11px]" style={{ color: 'var(--color-warning)' }}>
          Di luar batas wilayah — tidak dihitung dalam rekap wilayah.
        </p>
      )}

      <Field label="Alamat" value={marker.address} />
      <Field label="Wilayah" value={regionLabel(marker)} />
      <Field label="Kota" value={marker.city} />
      <Field label="Kode Customer" value={marker.customerCode} mono />
      <Field label="Telepon" value={marker.phone} mono />
      <Field
        label="Rating"
        value={
          marker.rating === null
            ? null
            : `${rf.format(marker.rating)} (${nf.format(marker.ratingCount ?? 0)})`
        }
      />
      <Field
        label="Perkiraan sistem"
        value={
          marker.placeKind && marker.placeKind !== 'unknown'
            ? `Perkiraan: ${{ distributor: 'distributor', processor: 'prosesor', retail: 'toko' }[marker.placeKind]}`
            : null
        }
      />
      <Field
        label="Koordinat"
        value={`${marker.lat.toFixed(5)}, ${marker.lng.toFixed(5)}`}
        mono
      />

      {marker.rawTypes.length > 0 && (
        <Field label="Kategori sumber" value={marker.rawTypes.join(', ')} />
      )}

      <div className="mt-1 flex flex-wrap gap-2">
        <MapsLink target={marker} />

        {marker.website && (
          <a
            href={marker.website}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-muted"
          >
            Website
          </a>
        )}
      </div>
    </div>
  )
}

function AreaDetail({
  area, markers, onSelectMarker, onDrill,
}: {
  area: AreaSummary
  markers: Marker[]
  onSelectMarker: (id: string) => void
  onDrill: (area: Area | null) => void
}) {
  const total = area.customers + area.prospects
  const coverage = total === 0 ? 0 : Math.round((area.customers / total) * 100)
  const canDrill = childLevel(area.level) !== null

  return (
    <div>
      <h2 className="mb-3 text-base font-semibold">{area.name}</h2>

      {area.whitespace && (
        <p
          className="mb-3 rounded-md px-2 py-1.5 text-[12px]"
          style={{
            background: 'color-mix(in oklch, var(--color-marker-prospect) 10%, transparent)',
            color: 'var(--color-marker-prospect)',
          }}
        >
          {nf.format(area.prospects)} usaha kaca, belum ada Customer MG.
        </p>
      )}

      {/* Prospects lead, matching what the shading encodes. */}
      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        <Stat label="Prospek" value={nf.format(area.prospects)} />
        <Stat label="Customer" value={nf.format(area.customers)} />
        <Stat label="Cakupan" value={`${coverage}%`} />
      </div>

      {canDrill && (
        <button
          type="button"
          onClick={() => onDrill(areaByCode(area.code))}
          className="mb-4 h-9 w-full rounded-md border border-border text-sm hover:bg-muted"
        >
          Telusuri {area.level === 'province' ? 'kabupaten/kota' : 'kecamatan'}
        </button>
      )}

      {markers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Belum ada lokasi di wilayah ini.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {markers.map((m) => (
            <li key={m.id} className="flex items-center gap-1 pr-1 hover:bg-muted">
              <button
                type="button"
                onClick={() => onSelectMarker(m.id)}
                className="flex h-11 min-w-0 flex-1 items-center gap-2 px-1 text-left"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    background:
                      m.kind === 'customer'
                        ? 'var(--color-marker-customer)'
                        : 'var(--color-marker-prospect)',
                  }}
                />
                <span className="min-w-0">
                  <span className="block truncate text-[13px]">{m.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {m.city}
                  </span>
                </span>
              </button>
              <MapsLink target={m} compact />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-muted p-2">
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  )
}
