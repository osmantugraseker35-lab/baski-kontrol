import { findShells, triangleCross, type Topology } from '../topology.js';
import type { Finding, Triangles } from '../types.js';

export function checkOpenEdges(p: Triangles, { corners, edges }: Topology): Finding {
  const open: number[] = [];
  for (let e = 0; e < edges.count; e++) {
    if (edges.forward[e] + edges.backward[e] === 1) open.push(e);
  }
  const at = cornerPositions(corners);
  const segments = new Float32Array(open.length * 6);
  open.forEach((e, i) => {
    segments.set(p.subarray(at[edges.lo[e]] * 3, at[edges.lo[e]] * 3 + 3), i * 6);
    segments.set(p.subarray(at[edges.hi[e]] * 3, at[edges.hi[e]] * 3 + 3), i * 6 + 3);
  });
  let length = 0;
  for (let i = 0; i < segments.length; i += 6) {
    length += Math.hypot(
      segments[i + 3] - segments[i],
      segments[i + 4] - segments[i + 1],
      segments[i + 5] - segments[i + 2],
    );
  }
  return { id: 'open-edges', level: open.length ? 'error' : 'ok', values: { count: open.length, length }, segments };
}

export function checkNonManifold(p: Triangles, { corners, edges }: Topology): Finding {
  const at = cornerPositions(corners);
  const segments: number[] = [];
  for (let e = 0; e < edges.count; e++) {
    if (edges.forward[e] + edges.backward[e] <= 2) continue;
    const a = at[edges.lo[e]] * 3;
    const b = at[edges.hi[e]] * 3;
    segments.push(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2]);
  }
  return {
    id: 'non-manifold',
    level: segments.length ? 'warn' : 'ok',
    values: { count: segments.length / 6 },
    segments: Float32Array.from(segments),
  };
}

/**
 * Yüzeyi içeri bakan üçgenleri bulur: ya komşusuyla aynı yönde dönüyordur ya da
 * bütün kabuk ters çevrilmiştir. Bir parçanın içindeki boşluk da ters kabuktur,
 * onu başka bir kabuğun içinde kalmasından tanırız.
 */
export function checkFlipped(p: Triangles, { edges }: Topology): Finding {
  const { shellOf, count } = findShells(edges);
  const volume = new Float64Array(count);
  const box = new Float32Array(count * 6);
  for (let s = 0; s < count; s++) box.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], s * 6);
  for (let t = 0; t < shellOf.length; t++) {
    const s = shellOf[t];
    const n = triangleCross(p, t);
    volume[s] += (p[t * 9] * n[0] + p[t * 9 + 1] * n[1] + p[t * 9 + 2] * n[2]) / 6;
    for (let v = 0; v < 9; v++) {
      const k = v % 3;
      box[s * 6 + k] = Math.min(box[s * 6 + k], p[t * 9 + v]);
      box[s * 6 + 3 + k] = Math.max(box[s * 6 + 3 + k], p[t * 9 + v]);
    }
  }
  const inside = (a: number, b: number) =>
    [0, 1, 2].every((k) => box[a * 6 + k] >= box[b * 6 + k] && box[a * 6 + 3 + k] <= box[b * 6 + 3 + k]);
  const outer = [...volume.keys()].filter((s) => volume[s] > 0);
  const inverted = new Uint8Array(count);
  for (let s = 0; s < count; s++) {
    if (volume[s] < -1e-3 && !outer.some((o) => inside(s, o))) inverted[s] = 1;
  }

  const triangles = new Set<number>();
  for (let t = 0; t < shellOf.length; t++) if (inverted[shellOf[t]]) triangles.add(t);
  let mismatched = 0;
  for (let e = 0; e < edges.count; e++) {
    if (edges.forward[e] + edges.backward[e] !== 2 || edges.forward[e] === 1) continue;
    mismatched++;
    triangles.add(edges.triA[e]).add(edges.triB[e]);
  }
  const shells = inverted.reduce((sum, v) => sum + v, 0);
  return {
    id: 'flipped',
    level: triangles.size ? 'error' : 'ok',
    values: { shells, edges: mismatched, count: triangles.size },
    triangles: Uint32Array.from(triangles),
  };
}

/** Köşe numarasından konum dizisindeki yerine. */
function cornerPositions(corners: Uint32Array): Uint32Array {
  const at = new Uint32Array(corners.length);
  for (let i = corners.length - 1; i >= 0; i--) at[corners[i]] = i;
  return at;
}
