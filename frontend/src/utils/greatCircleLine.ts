/**
 * A line between two [lng, lat] points along the great circle (the shortest way round the
 * globe), as enough points to look curved, with longitudes unwrapped so no step crosses the
 * 180th meridian the long way (a Tokyo-Seattle route goes east over the Pacific, not west).
 */
export function greatCircleLine(from: number[], to: number[], maxStepDeg = 2): number[][] {
  const rad = Math.PI / 180;
  const [lng1, lat1] = [from[0] * rad, from[1] * rad];
  const [lng2, lat2] = [to[0] * rad, to[1] * rad];
  const p1 = [Math.cos(lat1) * Math.cos(lng1), Math.cos(lat1) * Math.sin(lng1), Math.sin(lat1)];
  const p2 = [Math.cos(lat2) * Math.cos(lng2), Math.cos(lat2) * Math.sin(lng2), Math.sin(lat2)];
  const dot = Math.max(-1, Math.min(1, p1[0] * p2[0] + p1[1] * p2[1] + p1[2] * p2[2]));
  const angle = Math.acos(dot);
  const n = Math.max(1, Math.min(180, Math.ceil(angle / rad / maxStepDeg)));
  const out: number[][] = [];
  let prevLng = from[0];
  for (let i = 0; i <= n; i++) {
    let lng: number;
    let lat: number;
    if (i === 0) {
      [lng, lat] = [from[0], from[1]];
    } else {
      const f = i / n;
      // Slerp; a near-zero or near-antipodal angle falls back to a straight blend.
      const s = Math.sin(angle);
      const a = s > 1e-9 ? Math.sin((1 - f) * angle) / s : 1 - f;
      const b = s > 1e-9 ? Math.sin(f * angle) / s : f;
      const x = a * p1[0] + b * p2[0];
      const y = a * p1[1] + b * p2[1];
      const z = a * p1[2] + b * p2[2];
      lng = Math.atan2(y, x) / rad;
      lat = Math.atan2(z, Math.hypot(x, y)) / rad;
    }
    // Unwrap: keep each longitude within 180 degrees of the one before.
    while (lng - prevLng > 180) lng -= 360;
    while (lng - prevLng < -180) lng += 360;
    out.push([lng, lat]);
    prevLng = lng;
  }
  return out;
}
