/**
 * Deep link into Google Maps.
 *
 * When the marker came from Places we have its place_id, which opens the exact
 * business page rather than dropping a pin at a coordinate — that matters for
 * a salesperson who wants the phone number, hours and reviews. Customers we
 * only geocoded have no place_id, so they fall back to the coordinate.
 */
export function googleMapsUrl(
  marker: { lat: number; lng: number; placeId: string | null },
): string {
  const at = `${marker.lat},${marker.lng}`
  const q = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(at)}`
  return marker.placeId ? `${q}&query_place_id=${encodeURIComponent(marker.placeId)}` : q
}
