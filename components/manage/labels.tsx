import type { PlaceKind } from '@/lib/zonasi/types'
import type { LocationState } from '@/lib/zonasi/manage/summary'

/** One place for the words the operator sees, so the two tables agree. */
export const KIND_LABEL: Record<PlaceKind, string> = {
  distributor: 'Distributor',
  processor: 'Prosesor',
  retail: 'Toko',
  unknown: 'Lainnya',
}

export const LOCATION_LABEL: Record<LocationState, { label: string; hint: string; color: string }> = {
  exact: {
    label: 'Akurat',
    hint: 'Sesuai alamat',
    color: 'var(--primary)',
  },
  approximate: {
    label: 'Perkiraan',
    hint: 'Berdasarkan jalan atau kelurahan',
    color: 'var(--warning)',
  },
  city: {
    label: 'Pusat kota',
    hint: 'Berdasarkan pusat kota',
    color: 'var(--warning)',
  },
  missing: {
    label: 'Tanpa lokasi',
    hint: 'Koordinat belum diisi',
    color: 'var(--error)',
  },
}

/** A small coloured dot plus text — colour is never the only signal. */
export function StatusDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span className="size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
      {label}
    </span>
  )
}
