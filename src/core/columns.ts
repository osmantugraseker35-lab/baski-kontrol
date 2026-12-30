import type { Topology } from './topology.js';
import type { Triangles } from './types.js';

/**
 * Modeli tablaya dik sütunlara böler. Her sütunda malzemenin başladığı ve
 * bittiği yükseklikler tutulur. İç içe geçen parçalar sarım sayısıyla
 * birleştiği için dilimleyicinin gördüğü katı hacim elde edilir.
 */
export interface Columns {
  nx: number;
  ny: number;
  cell: number;
  originX: number;
  originY: number;
  /** i. sütunun aralıkları start[i] ile start[i + 1] arasındadır. */
  start: Uint32Array;
  bottom: Float32Array;
  top: Float32Array;
  /** Aralığın alt yüzünü oluşturan üçgen. */
  bottomTriangle: Uint32Array;
}

const MAX_CELLS = 640 * 640;

export function buildColumns(p: Triangles, topology: Topology, preferredCell: number): Columns {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i]);
    maxX = Math.max(maxX, p[i]);
    minY = Math.min(minY, p[i + 1]);
    maxY = Math.max(maxY, p[i + 1]);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const cell = Math.max(preferredCell, Math.sqrt((w * h) / MAX_CELLS), Math.max(w, h) / 4000);
  const nx = Math.max(1, Math.ceil(w / cell));
  const ny = Math.max(1, Math.ceil(h / cell));
  // Örnek noktaları köşelerin tam üstüne gelmesin diye ızgara hafifçe kaydırılır.
  const originX = minX + cell * 0.5137 - Math.max(0, nx * cell - w) / 2;
  const originY = minY + cell * 0.4871 - Math.max(0, ny * cell - h) / 2;
  const grid = { nx, ny, cell, originX, originY };

  const counts = new Uint32Array(nx * ny + 1);
  rasterize(p, topology.corners, grid, (column) => counts[column + 1]++);
  for (let i = 0; i < nx * ny; i++) counts[i + 1] += counts[i];

  const total = counts[nx * ny];
  const hitZ = new Float32Array(total);
  const hitSign = new Int8Array(total);
  const hitTriangle = new Uint32Array(total);
  const cursor = counts.slice(0, nx * ny);
  rasterize(p, topology.corners, grid, (column, z, sign, triangle) => {
    const at = cursor[column]++;
    hitZ[at] = z;
    hitSign[at] = sign;
    hitTriangle[at] = triangle;
  });

  const start = new Uint32Array(nx * ny + 1);
  const bottom = new Float32Array(total);
  const top = new Float32Array(total);
  const bottomTriangle = new Uint32Array(total);
  let n = 0;
  const order: number[] = [];
  for (let c = 0; c < nx * ny; c++) {
    start[c] = n;
    order.length = 0;
    for (let i = counts[c]; i < counts[c + 1]; i++) order.push(i);
    // Aynı yükseklikte giriş çıkıştan önce sayılır, böylece dip dibe parçalar bölünmez.
    order.sort((a, b) => hitZ[a] - hitZ[b] || hitSign[b] - hitSign[a]);
    let winding = 0;
    for (const i of order) {
      const before = winding;
      winding += hitSign[i];
      if (before === 0) {
        if (n > start[c] && hitZ[i] - top[n - 1] < 1e-3) {
          n--;
        } else {
          bottom[n] = hitZ[i];
          bottomTriangle[n] = hitTriangle[i];
        }
      } else if (winding === 0) {
        top[n] = hitZ[i];
        if (top[n] - bottom[n] > 1e-4) n++;
      }
    }
  }
  start[nx * ny] = n;
  return {
    ...grid,
    start,
    bottom: bottom.slice(0, n),
    top: top.slice(0, n),
    bottomTriangle: bottomTriangle.slice(0, n),
  };
}

type Hit = (column: number, z: number, sign: number, triangle: number) => void;

function rasterize(
  p: Triangles,
  corners: Uint32Array,
  grid: { nx: number; ny: number; cell: number; originX: number; originY: number },
  hit: Hit,
): void {
  const { nx, ny, cell, originX, originY } = grid;
  for (let t = 0; t < corners.length / 3; t++) {
    const i = t * 9;
    const ax = p[i], ay = p[i + 1], az = p[i + 2];
    const bx = p[i + 3], by = p[i + 4], bz = p[i + 5];
    const cx = p[i + 6], cy = p[i + 7], cz = p[i + 8];
    const va = corners[t * 3], vb = corners[t * 3 + 1], vc = corners[t * 3 + 2];
    if (va === vb || vb === vc || vc === va) continue;

    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - originY) / cell));
    const j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - originY) / cell));
    const zMin = Math.min(az, bz, cz);
    const zMax = Math.max(az, bz, cz);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

    for (let j = j0; j <= j1; j++) {
      const y = originY + j * cell;
      let xl = Infinity;
      let xr = -Infinity;
      const cross = (x0: number, y0: number, x1: number, y1: number) => {
        if (y0 <= y === y1 <= y) return;
        const x = x0 + ((y - y0) / (y1 - y0)) * (x1 - x0);
        if (x < xl) xl = x;
        if (x > xr) xr = x;
      };
      cross(ax, ay, bx, by);
      cross(bx, by, cx, cy);
      cross(cx, cy, ax, ay);
      if (xl > xr) continue;
      // Bir hücre pay bırakılır, kesin karar kenar testinde verilir.
      const i0 = Math.max(0, Math.floor((xl - originX) / cell));
      const i1 = Math.min(nx - 1, Math.ceil((xr - originX) / cell));
      for (let ix = i0; ix <= i1; ix++) {
        const x = originX + ix * cell;
        const s = side(ax, ay, va, bx, by, vb, x, y);
        if (side(bx, by, vb, cx, cy, vc, x, y) !== s || side(cx, cy, vc, ax, ay, va, x, y) !== s) continue;
        const wb = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area;
        const wc = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
        const z = az + wb * (bz - az) + wc * (cz - az);
        // Alta bakan yüz (saat yönü) malzemeye giriştir.
        hit(j * nx + ix, Number.isFinite(z) ? Math.min(zMax, Math.max(zMin, z)) : zMin, -s, t);
      }
    }
  }
}

/**
 * Kenarın hangi yanında olduğumuz. Uçlar köşe numarasına göre sıralanır ki
 * kenarı paylaşan iki üçgen yuvarlama hatasında da birbirinin tersini bulsun.
 */
function side(
  ax: number, ay: number, a: number,
  bx: number, by: number, b: number,
  x: number, y: number,
): number {
  if (a < b) return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0 ? 1 : -1;
  return (ax - bx) * (y - by) - (ay - by) * (x - bx) >= 0 ? -1 : 1;
}

export function solidVolume(columns: Columns): number {
  let sum = 0;
  for (let i = 0; i < columns.bottom.length; i++) sum += columns.top[i] - columns.bottom[i];
  return sum * columns.cell * columns.cell;
}

/** Nokta malzemenin içinde mi? Sütun çözünürlüğünde cevap verir. */
export function isSolid(columns: Columns, x: number, y: number, z: number): boolean {
  const ix = Math.round((x - columns.originX) / columns.cell);
  const iy = Math.round((y - columns.originY) / columns.cell);
  if (ix < 0 || iy < 0 || ix >= columns.nx || iy >= columns.ny) return false;
  const c = iy * columns.nx + ix;
  for (let i = columns.start[c]; i < columns.start[c + 1]; i++) {
    if (z > columns.bottom[i] && z < columns.top[i]) return true;
  }
  return false;
}

/** İlk katmanın tablaya değen alanı, mm². */
export function contactArea(columns: Columns, layerHeight: number): number {
  let cells = 0;
  for (let i = 0; i < columns.bottom.length; i++) {
    if (columns.bottom[i] <= layerHeight / 2 && columns.top[i] > layerHeight / 2) cells++;
  }
  return cells * columns.cell * columns.cell;
}
