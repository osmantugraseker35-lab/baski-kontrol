import { Bvh } from '../bvh.js';
import { groupRegions, triangleCross, type Topology } from '../topology.js';
import type { Finding, Settings, Triangles } from '../types.js';

const SKIN = 1e-3;
/** Karşı yüz bu kadar paralel değilse orası duvar değil köşedir. */
const PARALLEL = 0.85;
const MIN_AREA = 2;
/** Tek parça hâlinde bundan küçük bir bölgenin atlanması baskıyı bozmaz. */
const BROKEN_AREA = 10;

/**
 * Yüzeyden içeri ışın atıp karşı yüze kadar olan kalınlığı ölçer. Dik duvarda
 * sınır iki hat genişliği, yatay yüzeyde iki katmandır. Eğik yüzeyde ikisinin
 * katman kesitine düşen payı alınır. Sınırın yarısı tek hat ya da tek katman
 * demektir, ondan incesi basılmaz.
 */
export function checkThinWalls(p: Triangles, topology: Topology, settings: Settings): Finding {
  const bvh = new Bvh(p);
  const count = p.length / 9;
  const thinShare = new Float32Array(count);
  const thickness = new Float32Array(count).fill(Infinity);
  const limits = new Float32Array(count);

  for (let t = 0; t < count; t++) {
    const n = triangleCross(p, t);
    const length = Math.hypot(n[0], n[1], n[2]);
    if (length < 1e-9) continue;
    const nx = n[0] / length, ny = n[1] / length, nz = n[2] / length;
    const limit = 2 * Math.max(settings.nozzle * Math.hypot(nx, ny), settings.layerHeight * Math.abs(nz));
    limits[t] = limit;
    const samples = Math.min(12, Math.max(1, Math.ceil(length / 2 / 4)));
    let thin = 0;
    for (let s = 0; s < samples; s++) {
      const [x, y, z] = samplePoint(p, t, s, samples);
      const d = wallThickness(bvh, p, x, y, z, nx, ny, nz, limit);
      if (d >= limit || !isOutside(bvh, p, x, y, z, nx, ny, nz)) continue;
      thin++;
      thickness[t] = Math.min(thickness[t], d);
    }
    thinShare[t] = thin / samples;
  }

  const flagged = Uint8Array.from(thinShare, (share) => (share > 0.3 ? 1 : 0));
  const kept: number[] = [];
  let area = 0;
  let brokenArea = 0;
  let largestBroken = 0;
  let thinnest = Infinity;
  for (const region of groupRegions(p, topology, flagged)) {
    const parts = region.triangles.map((t) => ({ t, d: thickness[t], area: areaOf(p, t) * thinShare[t] }));
    const regionArea = parts.reduce((sum, r) => sum + r.area, 0);
    if (regionArea < MIN_AREA) continue;
    kept.push(...region.triangles);
    area += regionArea;
    const typical = weightedMedian(parts);
    thinnest = Math.min(thinnest, typical);
    const broken = parts.reduce((sum, r) => sum + (r.d < limits[r.t] / 2 ? r.area : 0), 0);
    brokenArea += broken;
    largestBroken = Math.max(largestBroken, broken);
  }
  // Aynı duvar iki yüzünden de ölçülür, alan tek yüz üzerinden verilir.
  area /= 2;
  brokenArea /= 2;
  largestBroken /= 2;
  return {
    id: 'thin-wall',
    level: largestBroken >= BROKEN_AREA ? 'error' : kept.length ? 'warn' : 'ok',
    values: { area, brokenArea, thickness: kept.length ? thinnest : 0 },
    triangles: Uint32Array.from(kept),
  };
}

function wallThickness(
  bvh: Bvh, p: Triangles,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
  limit: number,
): number {
  const hits: { t: number; facing: number }[] = [];
  bvh.forEachHit(x, y, z, -nx, -ny, -nz, limit + SKIN * 2, (t, triangle) => {
    if (t > SKIN) hits.push({ t, facing: facing(p, triangle, -nx, -ny, -nz) });
  });
  hits.sort((a, b) => a.t - b.t);
  let winding = 1;
  for (let i = 0; i < hits.length; i++) {
    winding += hits[i].facing > 0 ? -1 : 1;
    if (winding > 0) continue;
    // Hemen arkasında başka bir parça başlıyorsa duvar bitmemiştir.
    const next = hits[i + 1];
    if (next && next.facing < 0 && next.t - hits[i].t < SKIN * 2) continue;
    return hits[i].facing > PARALLEL ? hits[i].t : Infinity;
  }
  return Infinity;
}

/** İç içe geçen parçalarda başka bir parçanın içinde kalan yüzeyler ölçülmez. */
function isOutside(
  bvh: Bvh, p: Triangles,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
): boolean {
  let winding = 0;
  bvh.forEachHit(x, y, z, nx, ny, nz, 1e6, (t, triangle) => {
    if (t > SKIN) winding += facing(p, triangle, nx, ny, nz) > 0 ? 1 : -1;
  });
  return winding <= 0;
}

/** Işın ile üçgen normali arasındaki kosinüs. Artıysa ışın malzemeden çıkıyordur. */
function facing(p: Triangles, triangle: number, dx: number, dy: number, dz: number): number {
  const n = triangleCross(p, triangle);
  return (n[0] * dx + n[1] * dy + n[2] * dz) / (Math.hypot(n[0], n[1], n[2]) || 1);
}

/** Üçgenin üstüne düzgün yayılmış, her çalıştırmada aynı kalan noktalar (R2 dizisi). */
function samplePoint(p: Triangles, t: number, s: number, samples: number): [number, number, number] {
  let u = 1 / 3;
  let v = 1 / 3;
  if (samples > 1) {
    u = (0.5 + (s + 1) * 0.7548776662) % 1;
    v = (0.5 + (s + 1) * 0.5698402909) % 1;
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
  }
  const i = t * 9;
  const w = 1 - u - v;
  return [
    p[i] * w + p[i + 3] * u + p[i + 6] * v,
    p[i + 1] * w + p[i + 4] * u + p[i + 7] * v,
    p[i + 2] * w + p[i + 5] * u + p[i + 8] * v,
  ];
}

function areaOf(p: Triangles, t: number): number {
  const n = triangleCross(p, t);
  return Math.hypot(n[0], n[1], n[2]) / 2;
}

function weightedMedian(items: { d: number; area: number }[]): number {
  const sorted = [...items].sort((a, b) => a.d - b.d);
  const half = sorted.reduce((sum, r) => sum + r.area, 0) / 2;
  let sum = 0;
  for (const item of sorted) {
    sum += item.area;
    if (sum >= half) return item.d;
  }
  return Infinity;
}
