import snapshot from "../data/boundaries.json";
import {
  countryName,
  nearestCity,
  unpack,
  type ResolvedPlace,
} from "./geonames";

const boxes: Record<string, number[][]> = snapshot.bounds;
const shapes: Record<string, string> = snapshot.shapes;

// Return zero on an edge. Unknown or overlapping map units must not decide a border.
function inRing(x: number, y: number, deltas: number[]): -1 | 0 | 1 {
  let ax = 0,
    ay = 0,
    inside = false;
  for (let i = 0; i < deltas.length; i += 2) {
    const bx = ax + deltas[i]!,
      by = ay + deltas[i + 1]!;
    if (i) {
      const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      if (
        Math.abs(cross) < 1e-6 &&
        x >= Math.min(ax, bx) &&
        x <= Math.max(ax, bx) &&
        y >= Math.min(ay, by) &&
        y <= Math.max(ay, by)
      )
        return 0;
      if (ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay))
        inside = !inside;
    }
    ax = bx;
    ay = by;
  }
  return inside ? 1 : -1;
}
export function coordinateCountry(
  lat: number,
  lon: number,
): string | undefined {
  const x = lon * 1e4,
    y = lat * 1e4;
  let found: string | undefined;
  for (const [code, group] of Object.entries(boxes)) {
    let polygons: number[][][] | undefined;
    for (const [i, box] of group.entries()) {
      if (x < box[0]! || y < box[1]! || x > box[2]! || y > box[3]!) continue;
      polygons ??= unpack<number[][][]>(shapes[code]!);
      const [outer, ...holes] = polygons[i]!;
      const hit = inRing(x, y, outer!);
      if (hit === 0) return;
      if (hit === -1) continue;
      const cutouts = holes.map((ring) => inRing(x, y, ring));
      if (cutouts.includes(0)) return;
      if (cutouts.includes(1)) continue;
      if (code === "?" || (found && found !== code)) return;
      found = code;
    }
  }
  return found;
}

export function coordinateNames(
  lat: number,
  lon: number,
  needCity = true,
): ResolvedPlace {
  const found = coordinateCountry(lat, lon);
  if (!found) return {};
  const country = countryName(found);
  const city = needCity && nearestCity(found, lat, lon);
  return city || { country };
}
