// Distance between two GPS points on Earth, in metres (haversine formula).
// Accurate to well under a metre at office scale, which is all a geofence needs.

const EARTH_RADIUS_M = 6_371_000;

const toRad = (deg: number) => (deg * Math.PI) / 180;

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

/** GPS readings less accurate than this are rejected with "Weak GPS signal". */
export const MAX_GPS_ACCURACY_M = 100;

export type Corners = [number, number][]; // [lat, lng] x 4

/**
 * Metres outside a location's boundary (0 when inside). With 4 corners the boundary is that
 * shape; otherwise the circle of `radiusM` around the pin.
 */
export function metresOutside(lat: number, lng: number, loc: { lat: number; lng: number; radiusM: number; corners?: Corners | null }): number {
  const c = loc.corners;
  if (!c || c.length < 3) return Math.max(0, distanceMeters(lat, lng, loc.lat, loc.lng) - loc.radiusM);
  // Flat projection around the point (fine for an office-sized area).
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180), ky = 110_540;
  const pts = c.map(([a, b]) => [(b - lng) * kx, (a - lat) * ky] as const);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!, [xj, yj] = pts[j]!;
    if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) inside = !inside;
  }
  if (inside) return 0;
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [x1, y1] = pts[j]!, [x2, y2] = pts[i]!;
    const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / len));
    best = Math.min(best, Math.hypot(x1 + t * dx, y1 + t * dy));
  }
  return best;
}

/** Orders 4 corners round their centre so they join into one closed shape (no crossed "bow-tie"). */
export function orderCorners(c: Corners): Corners {
  const cy = c.reduce((a, p) => a + p[0], 0) / c.length, cx = c.reduce((a, p) => a + p[1], 0) / c.length;
  return [...c].sort((p, q) => Math.atan2(p[0] - cy, p[1] - cx) - Math.atan2(q[0] - cy, q[1] - cx));
}
