/**
 * Pan/zoom state for the Zona map, in viewBox coordinates.
 *
 * Kept as a pure module so the maths is testable without a DOM: every
 * interaction (wheel, drag, buttons, double-click) reduces to one of these
 * three functions.
 */
export interface View {
  k: number
  x: number
  y: number
}

export const MIN_K = 1
export const MAX_K = 60

export const IDENTITY: View = { k: 1, x: 0, y: 0 }

export function transformOf(v: View): string {
  return `translate(${v.x},${v.y}) scale(${v.k})`
}

/**
 * Keep the scaled content covering the viewport.
 *
 * At k = 1 this pins the translation to zero, so the map cannot be dragged
 * off screen when it is not zoomed in — the most common way a pannable map
 * gets "lost".
 */
export function clampView(v: View, w: number, h: number): View {
  const k = Math.min(MAX_K, Math.max(MIN_K, v.k))
  return {
    k,
    x: Math.min(0, Math.max(w * (1 - k), v.x)),
    y: Math.min(0, Math.max(h * (1 - k), v.y)),
  }
}

/**
 * Zoom by `factor` about the point (px, py), given in viewBox coordinates.
 *
 * Anchoring on the pointer is what makes wheel zoom feel like a map rather
 * than a slideshow: whatever is under the cursor stays under the cursor.
 */
export function zoomAt(
  v: View, px: number, py: number, factor: number, w: number, h: number,
): View {
  const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor))
  const applied = k / v.k
  return clampView(
    { k, x: px - (px - v.x) * applied, y: py - (py - v.y) * applied },
    w, h,
  )
}

export function panBy(v: View, dx: number, dy: number, w: number, h: number): View {
  return clampView({ ...v, x: v.x + dx, y: v.y + dy }, w, h)
}

/** Frame a bounding box, in viewBox coordinates, with a little margin. */
export function fitBox(
  box: [number, number, number, number], w: number, h: number, pad = 0.12,
): View {
  const [x0, y0, x1, y1] = box
  const bw = Math.max(x1 - x0, 1e-6)
  const bh = Math.max(y1 - y0, 1e-6)
  const k = Math.min(w / (bw * (1 + pad)), h / (bh * (1 + pad)))
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  return clampView({ k, x: w / 2 - cx * k, y: h / 2 - cy * k }, w, h)
}

/** A bounding box in viewBox coordinates, as [x0, y0, x1, y1]. */
export type Box = [number, number, number, number]

/**
 * The smallest box containing all of them, or null for none.
 *
 * Framing an island goes through here: an island has no geometry file of its
 * own, so its extent is the union of its member provinces' projected bounds.
 */
export function unionBox(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null
  let [x0, y0, x1, y1] = boxes[0]
  for (let i = 1; i < boxes.length; i++) {
    const b = boxes[i]
    x0 = Math.min(x0, b[0])
    y0 = Math.min(y0, b[1])
    x1 = Math.max(x1, b[2])
    y1 = Math.max(y1, b[3])
  }
  return [x0, y0, x1, y1]
}
