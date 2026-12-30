import type { Triangles } from './types.js';

export interface Topology {
  /** Üçgen başına 3 köşe numarası. Aynı konumdaki köşeler tek numara alır. */
  corners: Uint32Array;
  vertexCount: number;
  edges: Edges;
}

export interface Edges {
  count: number;
  lo: Uint32Array;
  hi: Uint32Array;
  /** Kenarı küçükten büyüğe (forward) ve büyükten küçüğe (backward) gezen üçgen sayısı. */
  forward: Uint16Array;
  backward: Uint16Array;
  /** Kenara değen ilk iki üçgen, yoksa -1. */
  triA: Int32Array;
  triB: Int32Array;
  /** Üçgen başına 3 kenar numarası. Alanı olmayan üçgenlerde -1. */
  ofTriangle: Int32Array;
}

export function buildTopology(triangles: Triangles): Topology {
  const { corners, vertexCount } = weld(triangles);
  return { corners, vertexCount, edges: buildEdges(corners) };
}

function tableSize(items: number): number {
  let size = 16;
  while (size < items * 2) size *= 2;
  return size;
}

function weld(positions: Triangles): { corners: Uint32Array; vertexCount: number } {
  const count = positions.length / 3;
  const inv = 1 / weldTolerance(positions);
  const mask = tableSize(count) - 1;
  const table = new Int32Array(mask + 1).fill(-1);
  const qx = new Int32Array(count);
  const qy = new Int32Array(count);
  const qz = new Int32Array(count);
  const corners = new Uint32Array(count);
  let vertexCount = 0;

  for (let i = 0; i < count; i++) {
    const x = Math.round(positions[i * 3] * inv);
    const y = Math.round(positions[i * 3 + 1] * inv);
    const z = Math.round(positions[i * 3 + 2] * inv);
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for (;;) {
      const v = table[slot];
      if (v < 0) {
        table[slot] = vertexCount;
        qx[vertexCount] = x;
        qy[vertexCount] = y;
        qz[vertexCount] = z;
        corners[i] = vertexCount++;
        break;
      }
      if (qx[v] === x && qy[v] === y && qz[v] === z) {
        corners[i] = v;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }
  return { corners, vertexCount };
}

function weldTolerance(positions: Triangles): number {
  let max = 0;
  for (let i = 0; i < positions.length; i++) max = Math.max(max, Math.abs(positions[i]));
  return Math.max(max * 1e-6, 1e-5);
}

function buildEdges(corners: Uint32Array): Edges {
  const max = corners.length;
  const mask = tableSize(max) - 1;
  const table = new Int32Array(mask + 1).fill(-1);
  const edges: Edges = {
    count: 0,
    lo: new Uint32Array(max),
    hi: new Uint32Array(max),
    forward: new Uint16Array(max),
    backward: new Uint16Array(max),
    triA: new Int32Array(max).fill(-1),
    triB: new Int32Array(max).fill(-1),
    ofTriangle: new Int32Array(max).fill(-1),
  };

  for (let t = 0; t < corners.length / 3; t++) {
    const tri = [corners[t * 3], corners[t * 3 + 1], corners[t * 3 + 2]];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[2] === tri[0]) continue;
    for (let k = 0; k < 3; k++) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      let slot = (Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663)) & mask;
      let e = table[slot];
      while (e >= 0 && (edges.lo[e] !== lo || edges.hi[e] !== hi)) {
        slot = (slot + 1) & mask;
        e = table[slot];
      }
      if (e < 0) {
        e = edges.count++;
        table[slot] = e;
        edges.lo[e] = lo;
        edges.hi[e] = hi;
      }
      if (a === lo) edges.forward[e]++;
      else edges.backward[e]++;
      if (edges.triA[e] < 0) edges.triA[e] = t;
      else if (edges.triB[e] < 0) edges.triB[e] = t;
      edges.ofTriangle[t * 3 + k] = e;
    }
  }
  return edges;
}

export class UnionFind {
  readonly parent: Uint32Array;

  constructor(size: number) {
    this.parent = new Uint32Array(size);
    for (let i = 0; i < size; i++) this.parent[i] = i;
  }

  find(i: number): number {
    const p = this.parent;
    while (p[i] !== i) {
      p[i] = p[p[i]];
      i = p[i];
    }
    return i;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** Kenar paylaşan üçgenleri aynı kabukta toplar, üçgen başına kabuk numarası döner. */
export function findShells(edges: Edges): { shellOf: Uint32Array; count: number } {
  const triangleCount = edges.ofTriangle.length / 3;
  const uf = new UnionFind(triangleCount);
  for (let t = 0; t < triangleCount; t++) {
    for (let k = 0; k < 3; k++) {
      const e = edges.ofTriangle[t * 3 + k];
      if (e >= 0) uf.union(t, edges.triA[e]);
    }
  }
  const ids = new Int32Array(triangleCount).fill(-1);
  const shellOf = new Uint32Array(triangleCount);
  let count = 0;
  for (let t = 0; t < triangleCount; t++) {
    const root = uf.find(t);
    if (ids[root] < 0) ids[root] = count++;
    shellOf[t] = ids[root];
  }
  return { shellOf, count };
}

export interface Region {
  triangles: number[];
  area: number;
  /** Alan / çevre oranından kestirilen ortalama genişlik. */
  width: number;
}

/** İşaretli üçgenleri komşuluğa göre gruplar. Gürültüyü alan ve genişlikle elemek için kullanılır. */
export function groupRegions(triangles: Triangles, topology: Topology, flagged: Uint8Array): Region[] {
  const { edges } = topology;
  const uf = new UnionFind(flagged.length);
  for (let e = 0; e < edges.count; e++) {
    const a = edges.triA[e];
    const b = edges.triB[e];
    if (b >= 0 && flagged[a] && flagged[b]) uf.union(a, b);
  }
  const byRoot = new Map<number, { triangles: number[]; area: number; perimeter: number }>();
  for (let t = 0; t < flagged.length; t++) {
    if (!flagged[t]) continue;
    const root = uf.find(t);
    let region = byRoot.get(root);
    if (!region) byRoot.set(root, (region = { triangles: [], area: 0, perimeter: 0 }));
    region.triangles.push(t);
    region.area += triangleArea(triangles, t);
    for (let k = 0; k < 3; k++) {
      const e = edges.ofTriangle[t * 3 + k];
      if (e < 0) continue;
      const other = edges.triA[e] === t ? edges.triB[e] : edges.triA[e];
      if (other < 0 || !flagged[other]) region.perimeter += edgeLength(triangles, t, k);
    }
  }
  return [...byRoot.values()].map((r) => ({
    triangles: r.triangles,
    area: r.area,
    width: r.perimeter > 0 ? (2 * r.area) / r.perimeter : Infinity,
  }));
}

export function triangleArea(p: Triangles, t: number): number {
  const n = triangleCross(p, t);
  return Math.hypot(n[0], n[1], n[2]) / 2;
}

/** Normalize edilmemiş normal. Uzunluğu alanın iki katıdır. */
export function triangleCross(p: Triangles, t: number): [number, number, number] {
  const i = t * 9;
  const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
  const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

function edgeLength(p: Triangles, t: number, k: number): number {
  const a = t * 9 + k * 3;
  const b = t * 9 + ((k + 1) % 3) * 3;
  return Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
}
