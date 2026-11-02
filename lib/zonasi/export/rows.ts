/**
 * The sheet, as data: which markers go in it and what each row says.
 *
 * Pure on purpose. The dialog runs this to show "N lokasi akan diekspor" and
 * the route runs it to fill the workbook, so the count a user reads and the
 * file they get cannot disagree. No exceljs here — that would drag a
 * server-external package into the browser bundle.
 */
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { googleMapsUrl } from '@/lib/zonasi/client/mapsUrl'
import { ORIGIN_LABEL, type Origin } from '@/lib/zonasi/origin'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { MarkerState } from '@/lib/zonasi/matchState'
import type { ProvinceCode } from '@/lib/zonasi/types'

export interface ExportCriteria {
  /** Province slugs. Empty means an empty file — see selectExportMarkers. */
  provinces: ProvinceCode[]
  origins: Origin[]
}

export interface ExportRow {
  nama: string
  asal: string
  kode: string | null
  provinsi: string | null
  kabupaten: string | null
  kecamatan: string | null
  alamat: string | null
  telepon: string | null
  rating: number | null
  maps: string
  status: string
  alasan: string | null
}

export interface ExportColumn {
  key: keyof ExportRow
  header: string
  width: number
}

export const EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'nama', header: 'Nama', width: 38 },
  { key: 'asal', header: 'Asal Data', width: 20 },
  { key: 'kode', header: 'Kode Customer', width: 14 },
  { key: 'provinsi', header: 'Provinsi', width: 20 },
  { key: 'kabupaten', header: 'Kabupaten/Kota', width: 22 },
  { key: 'kecamatan', header: 'Kecamatan', width: 20 },
  { key: 'alamat', header: 'Alamat', width: 46 },
  { key: 'telepon', header: 'Telepon', width: 18 },
  { key: 'rating', header: 'Rating', width: 9 },
  { key: 'maps', header: 'Link Google Maps', width: 32 },
  // Last on purpose. Appending leaves every column anyone already filters or
  // VLOOKUPs by where it was, and keeps the free-text Alasan out of the middle
  // of the sheet, where a 46-wide column pushes the address off screen.
  { key: 'status', header: 'Status', width: 26 },
  { key: 'alasan', header: 'Alasan', width: 46 },
]

/**
 * The status as a sheet should say it: what the row is, then the doubt.
 *
 * Not STATE_LABEL, which is a sentence written for the map's detail panel
 * ("Belum dicocokkan dengan data ERP atau kunjungan" does not belong in a
 * filter dropdown). Keyed on MarkerState rather than on `kind`, so a sixth
 * state cannot slip in unlabelled.
 */
const STATUS_LABEL: Record<MarkerState, string> = {
  'customer-confirmed': 'Customer MGF (dikonfirmasi)',
  'customer-auto': 'Customer MGF (perlu konfirmasi)',
  'customer-review': 'Customer MGF (perlu dicek)',
  'prospect-rejected': 'Prospek (bukan Customer)',
  'prospect-none': 'Prospek',
}

/**
 * A marker drawn from the customer registry is an MGF customer by its own
 * record — there is no scraped place, so no match to rule on. Its state is
 * 'prospect-none' because it has no `matches` row, which STATUS_LABEL would
 * print as "Prospek": true of the state, flatly wrong about the business.
 */
export function exportStatus(marker: Marker): string {
  if (marker.source === 'customer') return 'Customer MGF (data ERP)'
  return STATUS_LABEL[marker.state]
}

const collator = new Intl.Collator('id-ID', { sensitivity: 'base', ignorePunctuation: true })

/** The region's name, or nothing. A bare code in a cell helps no one. */
function areaName(code: string | null): string | null {
  if (!code) return null
  return areaByCode(code)?.name ?? null
}

/**
 * The markers the dialog asked for, sorted the way the sheet reads:
 * province, then kabupaten, then company.
 *
 * An empty list on either side selects nothing rather than everything. The
 * dialog ticks every box it offers, so "nothing ticked, nothing exported" is
 * the only reading that follows from what is on screen.
 */
export function selectExportMarkers(
  markers: readonly Marker[],
  { provinces, origins }: ExportCriteria,
): Marker[] {
  const wantProvince = new Set(provinces)
  const wantOrigin = new Set(origins)
  return markers
    .filter((m) => wantProvince.has(m.provinceCode) && wantOrigin.has(m.origin))
    .sort((a, b) =>
      collator.compare(areaName(a.provinceCode) ?? '', areaName(b.provinceCode) ?? '')
      || collator.compare(areaName(a.kabCode) ?? '', areaName(b.kabCode) ?? '')
      || collator.compare(a.name, b.name),
    )
}

export function toExportRow(marker: Marker): ExportRow {
  return {
    nama: marker.name,
    asal: ORIGIN_LABEL[marker.origin],
    kode: marker.customerCode,
    provinsi: areaName(marker.provinceCode),
    kabupaten: areaName(marker.kabCode),
    kecamatan: areaName(marker.kecCode),
    alamat: marker.address,
    telepon: marker.phone,
    rating: marker.rating,
    maps: googleMapsUrl(marker),
    status: exportStatus(marker),
    alasan: marker.matchReason,
  }
}
