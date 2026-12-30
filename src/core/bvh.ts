import type { Triangles } from './types.js';

const LEAF_SIZE = 6;

/** Işın sorguları için sınırlayıcı kutu ağacı. */
export class Bvh {
  private readonly order: Uint32Array;
  private readonly bounds: Float32Array;
  /** Yaprakta ilk üçgen, dalda sağ çocuk. */
  private readonly first: Uint32Array;
  /** Yaprakta üçgen sayısı, dalda 0. */
  private readonly count: Uint32Array;
  private nodeCount = 0;
  private readonly stack = new Uint32Array(128);

  constructor(private readonly p: Triangles) {
    const n = p.length / 9;
    this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.order[i] = i;
    const maxNodes = Math.max(1, 2 * n);
    this.bounds = new Float32Array(maxNodes * 6);
    this.first = new Uint32Array(maxNodes);
    this.count = new Uint32Array(maxNodes);

    const centers = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) {
        centers[t * 3 + k] = (p[t * 9 + k] + p[t * 9 + 3 + k] + p[t * 9 + 6 + k]) / 3;
      }
    }
    if (n > 0) this.build(0, n, centers);
  }

  private build(from: number, to: number, centers: Float32Array): number {
    const node = this.nodeCount++;
    const b = node * 6;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const cLo = [Infinity, Infinity, Infinity];
    const cHi = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) {
      const t = this.order[i];
      for (let k = 0; k < 3; k++) {
        for (let v = 0; v < 9; v += 3) {
          const value = this.p[t * 9 + v + k];
          if (value < lo[k]) lo[k] = value;
          if (value > hi[k]) hi[k] = value;
        }
        const c = centers[t * 3 + k];
        if (c < cLo[k]) cLo[k] = c;
        if (c > cHi[k]) cHi[k] = c;
      }
    }
    this.bounds.set([...lo, ...hi], b);

    const extent = [cHi[0] - cLo[0], cHi[1] - cLo[1], cHi[2] - cLo[2]];
    const axis = extent[0] > extent[1] ? (extent[0] > extent[2] ? 0 : 2) : extent[1] > extent[2] ? 1 : 2;
    if (to - from <= LEAF_SIZE || extent[axis] === 0) {
      this.first[node] = from;
      this.count[node] = to - from;
      return node;
    }

    let mid = this.partition(from, to, axis, (cLo[axis] + cHi[axis]) / 2, centers);
    // Üçgenler bir yana yığıldıysa ağaç zincire dönmesin diye ortadan bölünür.
    if (mid - from < (to - from) / 16 || to - mid < (to - from) / 16) {
      this.order.subarray(from, to).sort((a, c) => centers[a * 3 + axis] - centers[c * 3 + axis]);
      mid = (from + to) >> 1;
    }
    this.build(from, mid, centers);
    this.first[node] = this.build(mid, to, centers);
    return node;
  }

  private partition(from: number, to: number, axis: number, split: number, centers: Float32Array): number {
    let i = from;
    let j = to - 1;
    while (i <= j) {
      if (centers[this.order[i] * 3 + axis] < split) i++;
      else {
        const tmp = this.order[i];
        this.order[i] = this.order[j];
        this.order[j--] = tmp;
      }
    }
    return i;
  }

  /** Işının 0 ile maxT arasında kestiği bütün üçgenleri bildirir. */
  forEachHit(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    maxT: number,
    visit: (t: number, triangle: number) => void,
  ): void {
    if (this.nodeCount === 0) return;
    const { bounds, first, count, stack } = this;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let depth = 0;
    stack[depth++] = 0;
    while (depth > 0) {
      const node = stack[--depth];
      const b = node * 6;
      const x0 = (bounds[b] - ox) * ix, x1 = (bounds[b + 3] - ox) * ix;
      const y0 = (bounds[b + 1] - oy) * iy, y1 = (bounds[b + 4] - oy) * iy;
      const z0 = (bounds[b + 2] - oz) * iz, z1 = (bounds[b + 5] - oz) * iz;
      // 0 * Infinity NaN üretir. min/max sırası NaN gelen ekseni yok sayar.
      let near = 0, far = maxT;
      if (Math.min(x0, x1) > near) near = Math.min(x0, x1);
      if (Math.max(x0, x1) < far) far = Math.max(x0, x1);
      if (Math.min(y0, y1) > near) near = Math.min(y0, y1);
      if (Math.max(y0, y1) < far) far = Math.max(y0, y1);
      if (Math.min(z0, z1) > near) near = Math.min(z0, z1);
      if (Math.max(z0, z1) < far) far = Math.max(z0, z1);
      if (near > far * (1 + 1e-6) + 1e-6) continue;
      if (count[node] === 0) {
        stack[depth++] = first[node];
        stack[depth++] = node + 1;
        continue;
      }
      for (let i = first[node]; i < first[node] + count[node]; i++) {
        const triangle = this.order[i];
        const t = this.intersect(triangle, ox, oy, oz, dx, dy, dz);
        if (t >= 0 && t <= maxT) visit(t, triangle);
      }
    }
  }

  /** Möller–Trumbore. Kesişme yoksa -1. */
  private intersect(
    triangle: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
  ): number {
    const p = this.p;
    const i = triangle * 9;
    const e1x = p[i + 3] - p[i], e1y = p[i + 4] - p[i + 1], e1z = p[i + 5] - p[i + 2];
    const e2x = p[i + 6] - p[i], e2y = p[i + 7] - p[i + 1], e2z = p[i + 8] - p[i + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-14) return -1;
    const inv = 1 / det;
    const sx = ox - p[i], sy = oy - p[i + 1], sz = oz - p[i + 2];
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) return -1;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) return -1;
    return (e2x * qx + e2y * qy + e2z * qz) * inv;
  }
}
