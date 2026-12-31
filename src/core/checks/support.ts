import { isSolid, type Columns } from '../columns.js';
import { groupRegions, triangleCross, UnionFind, type Topology } from '../topology.js';
import type { Finding, Settings, Triangles } from '../types.js';
import { measureSpans } from './spans.js';

const MIN_OVERHANG_AREA = 5;
const MIN_OVERHANG_WIDTH = 0.8;

export function checkOverhang(
  p: Triangles,
  topology: Topology,
  columns: Columns,
  settings: Settings,
): { finding: Finding; supportMm3: number } {
  const count = p.length / 9;
  const flagged = new Uint8Array(count);
  // Ortası gömülü olup bir ucu boşta kalan üçgenler de eklenmiş hâli.
  const reaching = new Uint8Array(count);
  const limit = -Math.sin((settings.overhangAngle * Math.PI) / 180);
  for (let t = 0; t < count; t++) {
    const n = triangleCross(p, t);
    const length = Math.hypot(n[0], n[1], n[2]);
    if (length < 1e-9 || n[2] / length >= limit - 1e-4) continue;
    const i = t * 9;
    if (Math.max(p[i + 2], p[i + 5], p[i + 8]) < settings.layerHeight) continue;
    if (!isBuried(p, i, columns, [-1])) flagged[t] = reaching[t] = 1;
    else if (!isBuried(p, i, columns, [0, 1, 2])) reaching[t] = 1;
  }

  // İki küme ayrı süzülür: eklenen ince dilimler bir bölgenin ortalama enini düşürüp onu elemesin.
  const kept = new Set<number>();
  for (const set of [flagged, reaching]) {
    for (const region of groupRegions(p, topology, set)) {
      if (region.area < MIN_OVERHANG_AREA || region.width < MIN_OVERHANG_WIDTH) continue;
      for (const t of region.triangles) kept.add(t);
    }
  }

  const candidate = new Uint8Array(count);
  for (const t of kept) candidate[t] = 1;
  const open = new Uint8Array(columns.bottom.length);
  for (let i = 0; i < open.length; i++) {
    if (candidate[columns.bottomTriangle[i]] && columns.bottom[i] > settings.layerHeight / 2) open[i] = 1;
  }
  // Aynı tavanda komşu iki hücre arasında beklenecek en büyük yükseklik farkı.
  const maxStep = (columns.cell * 1.5) / Math.tan((settings.overhangAngle * Math.PI) / 180);
  const spans = measureSpans(columns, open, maxStep);

  const needed = new Set(spans.support);
  let gap = 0;
  const risky = new Set<number>();
  for (let c = 0; c < columns.nx * columns.ny; c++) {
    for (let i = columns.start[c]; i < columns.start[c + 1]; i++) {
      if (!needed.has(i)) continue;
      risky.add(columns.bottomTriangle[i]);
      gap += columns.bottom[i] - (i > columns.start[c] ? columns.top[i - 1] : 0);
    }
  }
  const supportMm3 = gap * columns.cell * columns.cell;
  const { area, bridge, reach, floating } = spans;
  return {
    supportMm3,
    finding: {
      id: 'overhang',
      level: needed.size ? 'warn' : 'ok',
      values: { area, bridge, reach, floating, angle: settings.overhangAngle, supportCm3: supportMm3 / 1000 },
      triangles: Uint32Array.from(risky),
    },
  };
}

/**
 * Yüzün hemen altı doluysa orası iç içe geçen iki parçanın birleşimidir, çıkıntı değil.
 * Yalnız ortasına bakmak yetmez: büyük bir üçgenin ortası duvarın üstüne, ucu boşluğa denk gelebilir.
 * `points`: -1 üçgenin ortası, 0-2 o köşeye doğru yolun beşte dördü.
 */
function isBuried(p: Triangles, i: number, columns: Columns, points: number[]): boolean {
  return points.every((corner) => {
    const at = (axis: number) => {
      const middle = (p[i + axis] + p[i + 3 + axis] + p[i + 6 + axis]) / 3;
      return corner < 0 ? middle : middle * 0.2 + p[i + 3 * corner + axis] * 0.8;
    };
    return isSolid(columns, at(0), at(1), at(2) - columns.cell * 0.75 - 0.02);
  });
}

/**
 * Sütun aralıklarını katmanlara oturtur ve iki şey arar:
 *  - kopuk: tablaya hiçbir yoldan bağlanmayan gövde, destekle de kurtulmaz
 *  - ada: sonradan gövdeye bağlansa da ilk katmanı boşlukta başlayan bölge
 */
export function checkFloating(
  p: Triangles,
  shellOf: Uint32Array,
  columns: Columns,
  settings: Settings,
): { detached: Finding; islands: Finding } {
  const h = settings.layerHeight;
  const total = columns.bottom.length;
  const birth = new Int32Array(total);
  const death = new Int32Array(total);
  for (let i = 0; i < total; i++) {
    birth[i] = Math.max(0, Math.ceil(columns.bottom[i] / h - 0.5));
    death[i] = Math.ceil(columns.top[i] / h - 0.5) - 1;
  }

  const columnOf = new Uint32Array(total);
  for (let c = 0; c < columns.nx * columns.ny; c++) columnOf.fill(c, columns.start[c], columns.start[c + 1]);

  const body = connectBodies(columns);
  const grounded = new Uint8Array(total);
  const groundedShell = new Set<number>();
  for (let i = 0; i < total; i++) if (birth[i] === 0) grounded[body.find(i)] = 1;
  for (let i = 0; i < total; i++) if (grounded[body.find(i)]) groundedShell.add(shellOf[columns.bottomTriangle[i]]);
  // İnce bir köprü sütunların arasından kaçabilir. Aynı kabuğun başka bir yeri
  // tablaya bağlıysa gövde kopuk değildir.
  const isDetached = (i: number) =>
    !grounded[body.find(i)] && !groundedShell.has(shellOf[columns.bottomTriangle[i]]);

  const cellArea = columns.cell * columns.cell;
  const detachedVolume = new Map<number, number>();
  const detachedTriangles = new Set<number>();
  for (let i = 0; i < total; i++) {
    if (!isDetached(i)) continue;
    const root = body.find(i);
    detachedVolume.set(root, (detachedVolume.get(root) ?? 0) + (columns.top[i] - columns.bottom[i]) * cellArea);
    detachedTriangles.add(shellOf[columns.bottomTriangle[i]]);
  }

  const islands = findIslands(columns, columnOf, birth, death, isDetached).filter((cells) => {
    const volume = cells.reduce((sum, i) => sum + (columns.top[i] - columns.bottom[i]) * cellArea, 0);
    return volume > 0.05;
  });
  const lowest = islands.length ? Math.min(...islands.map((cells) => columns.bottom[cells[0]])) : 0;
  const islandTriangles = new Set(islands.flat().map((i) => columns.bottomTriangle[i]));

  const inDetached: number[] = [];
  if (detachedTriangles.size) {
    for (let t = 0; t < p.length / 9; t++) if (detachedTriangles.has(shellOf[t])) inDetached.push(t);
  }
  return {
    detached: {
      id: 'detached',
      level: detachedVolume.size ? 'error' : 'ok',
      values: { count: detachedVolume.size, volume: [...detachedVolume.values()].reduce((a, b) => a + b, 0) },
      triangles: Uint32Array.from(inDetached),
    },
    islands: {
      id: 'islands',
      level: islands.length ? 'warn' : 'ok',
      values: { count: islands.length, lowest },
      triangles: Uint32Array.from(islandTriangles),
    },
  };
}

function connectBodies(columns: Columns): UnionFind {
  const { nx, ny, start, bottom, top } = columns;
  const uf = new UnionFind(bottom.length);
  const link = (a: number, b: number) => {
    let i = start[a];
    let j = start[b];
    while (i < start[a + 1] && j < start[b + 1]) {
      if (bottom[i] <= top[j] && bottom[j] <= top[i]) uf.union(i, j);
      if (top[i] < top[j]) i++;
      else j++;
    }
  };
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const c = y * nx + x;
      if (x + 1 < nx) link(c, c + 1);
      if (y + 1 < ny) link(c, c + nx);
      if (x + 1 < nx && y + 1 < ny) link(c, c + nx + 1);
      if (x > 0 && y + 1 < ny) link(c, c + nx - 1);
    }
  }
  return uf;
}

/**
 * Bir ada ancak yeni bir aralığın başladığı katmanda doğabilir. Bu yüzden bütün
 * katmanları gezmek yerine yalnızca o katmanda başlayan aralıklara bakılır.
 */
function findIslands(
  columns: Columns,
  columnOf: Uint32Array,
  birth: Int32Array,
  death: Int32Array,
  skip: (i: number) => boolean,
): number[][] {
  const { nx, ny, start } = columns;
  const seen = new Uint8Array(birth.length);
  const islands: number[][] = [];
  const order = [...birth.keys()].filter((i) => birth[i] > 0 && death[i] >= birth[i] && !skip(i));

  for (const seed of order) {
    if (seen[seed]) continue;
    const layer = birth[seed];
    const cells = [seed];
    let supported = false;
    seen[seed] = 1;
    for (let head = 0; head < cells.length; head++) {
      const c = columnOf[cells[head]];
      const cx = c % nx;
      const cy = (c - cx) / nx;
      for (let y = Math.max(0, cy - 1); y <= Math.min(ny - 1, cy + 1); y++) {
        for (let x = Math.max(0, cx - 1); x <= Math.min(nx - 1, cx + 1); x++) {
          const other = y * nx + x;
          for (let i = start[other]; i < start[other + 1]; i++) {
            if (birth[i] < layer && death[i] >= layer - 1) supported = true;
            else if (birth[i] === layer && death[i] >= layer && !seen[i]) {
              seen[i] = 1;
              cells.push(i);
            }
          }
        }
      }
    }
    if (!supported) islands.push(cells);
  }
  return islands;
}
