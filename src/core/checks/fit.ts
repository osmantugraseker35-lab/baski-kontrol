import type { Finding, Settings, Triangles } from '../types.js';

/** Bu boydan küçük modeller çoğunlukla metre ya da inç olarak dışa aktarılmıştır. */
const SUSPICIOUS_SIZE = 5;

export function checkScale(size: { x: number; y: number; z: number }): Finding {
  const largest = Math.max(size.x, size.y, size.z);
  return { id: 'scale', level: largest < SUSPICIOUS_SIZE ? 'warn' : 'ok', values: { largest } };
}

/** Tablaya sığmıyorsa Z ekseninde döndürerek de dener. */
export function checkBedFit(p: Triangles, height: number, { bed }: Settings): Finding {
  const hull = convexHull(p);
  let best = { angle: 0, x: Infinity, y: Infinity, over: Infinity };
  for (let angle = 0; angle < 180; angle++) {
    const rad = (angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of hull) {
      const rx = x * cos - y * sin;
      const ry = x * sin + y * cos;
      minX = Math.min(minX, rx);
      maxX = Math.max(maxX, rx);
      minY = Math.min(minY, ry);
      maxY = Math.max(maxY, ry);
    }
    const w = maxX - minX;
    const d = maxY - minY;
    const over = Math.max(0, w - bed.x, d - bed.y);
    if (over < best.over) best = { angle, x: w, y: d, over };
    if (over === 0) break;
  }
  const overZ = Math.max(0, height - bed.z);
  const fits = best.over === 0 && overZ === 0;
  return {
    id: 'bed-fit',
    level: fits ? (best.angle === 0 ? 'ok' : 'warn') : 'error',
    values: {
      bedX: bed.x, bedY: bed.y, bedZ: bed.z,
      angle: best.angle,
      over: Math.max(best.over, overZ),
      // Taşan ölçüyü tablaya sığdıracak en büyük ölçek.
      scale: Math.min(1, bed.z / height, maxScale(hull, bed)) * 100,
    },
  };
}

function maxScale(hull: [number, number][], bed: { x: number; y: number }): number {
  let best = 0;
  for (let angle = 0; angle < 180; angle++) {
    const rad = (angle * Math.PI) / 180;
    const xs = hull.map(([x, y]) => x * Math.cos(rad) - y * Math.sin(rad));
    const ys = hull.map(([x, y]) => x * Math.sin(rad) + y * Math.cos(rad));
    const w = Math.max(...xs) - Math.min(...xs);
    const d = Math.max(...ys) - Math.min(...ys);
    best = Math.max(best, Math.min(bed.x / w, bed.y / d));
  }
  return best;
}

/** Dış hattın köşeleri, üçgen dizisiyle aynı x y z düzeninde. checkBedFit için yeterli. */
export function footprint(p: Triangles): Float32Array {
  return Float32Array.from(convexHull(p).flatMap(([x, y]) => [x, y, 0]));
}

export function checkBedContact(contactMm2: number, height: number): Finding {
  // Küçük tabanlı uzun parça baskının ortasında tabladan kopar.
  const slender = height / Math.sqrt(Math.max(contactMm2, 1e-6));
  const weak = height > 3 && (contactMm2 < 15 || slender > 8);
  return { id: 'bed-contact', level: weak ? 'warn' : 'ok', values: { area: contactMm2, height } };
}

/** Andrew'un tek zincir algoritması. */
function convexHull(p: Triangles): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < p.length; i += 3) points.push([p[i], p[i + 1]]);
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (source: [number, number][]) => {
    const out: [number, number][] = [];
    for (const q of source) {
      while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...chain(points), ...chain(points.reverse())];
}

function turn(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
