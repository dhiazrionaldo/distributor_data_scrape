/** Client-safe: imported by the edit dialogs, so it must not reach the database modules. */

/**
 * Reads coordinates however an operator is likely to have them: Google Maps'
 * right-click copy ("-6.2001, 106.8166"), a pasted maps URL, or two numbers
 * with any separator. Range is checked here; "inside Indonesia" stays a
 * server-side rule.
 */
export function parseCoordinates(text: string): { lat: number; lng: number } | null {
  const nums = text.match(/-?\d+(?:\.\d+)?/g)
  if (!nums || nums.length < 2) return null
  const lat = Number(nums[0])
  const lng = Number(nums[1])
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat, lng }
}
