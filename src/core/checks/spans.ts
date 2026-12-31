import type { Columns } from '../columns.js';

/**
 * İki ucu tutunan köprüde hat iki duvar arasında gerilir. Parça soğutması açık bir
 * yazıcı PLA'da 10 mm'yi belirgin sarkma olmadan geçer.
 */
export const BRIDGE_LIMIT = 10;
/**
 * Ucu boşta kalan çıkıntıda hattın tutunacağı ikinci uç yoktur. 2 mm, 0,4 mm
 * nozülle beş hat eder, daha ötesi aşağı kıvrılır.
 */
export const REACH_LIMIT = 2;
/** Izgaranın köşelerde bıraktığı tek tük hücreler uyarı sayılmaz. */
const MIN_RISK_AREA = 1;

export interface Spans {
  /** Destek isteyen sütun aralıkları. */
  support: number[];
  /** Destek isteyen bölgelerin yatay alanı, mm². */
  area: number;
  /** Sınırı aşan en uzun köprü ve boşta çıkıntı, mm. Aşan yoksa geçilen en uzunu. */
  bridge: number;
  reach: number;
  /** Aynı yükseklikte hiçbir dayanağı olmayan bölge sayısı. */
  floating: number;
}

const ANCHOR = -1;
const FREE = -2;
const AROUND = [[1, 0], [0, 1], [1, 1], [1, -1], [-1, 0], [0, -1], [-1, -1], [-1, 1]];
/**
 * Köprü 5°'de bir aranır, sonuç parçanın tablada nasıl döndüğüne bağlı kalmasın.
 * Her doğrultu bir ana eksende hücre hücre ilerler, diğer eksen eğim kadar kayar.
 */
const LINES = Array.from({ length: 36 }, (_, k) => {
  const a = (k * Math.PI) / 36;
  const [x, y] = [Math.cos(a), Math.sin(a)];
  const steep = Math.abs(y) > Math.abs(x);
  return { steep, slope: steep ? x / y : y / x };
});

/**
 * Alt yüzü açı sınırını aşan sütun aralıklarını bitişik tavanlara ayırır ve her
 * hücrede iki şey ölçer: hücreden geçen, iki ucu da dayanağa varan en kısa doğru
 * (köprü) ve en yakın dayanağa olan yatay mesafe (boşta çıkıntı).
 */
export function measureSpans(columns: Columns, open: Uint8Array, maxStep: number): Spans {
  const { nx, ny, cell, start, bottom, top } = columns;
  const total = bottom.length;
  const columnOf = new Uint32Array(total);
  for (let c = 0; c < nx * ny; c++) columnOf.fill(c, start[c], start[c + 1]);

  const regionOf = new Int32Array(total).fill(-1);
  const regions: number[][] = [];
  const neighbourColumn = (i: number, dx: number, dy: number) => {
    const c = columnOf[i];
    const x = (c % nx) + dx;
    const y = Math.floor(c / nx) + dy;
    return x < 0 || y < 0 || x >= nx || y >= ny ? -1 : y * nx + x;
  };
  const sameCeiling = (i: number, c: number) => {
    for (let j = start[c]; j < start[c + 1]; j++) {
      if (open[j] && Math.abs(bottom[j] - bottom[i]) <= maxStep) return j;
    }
    return -1;
  };

  for (let seed = 0; seed < total; seed++) {
    if (!open[seed] || regionOf[seed] >= 0) continue;
    const nodes = [seed];
    regionOf[seed] = regions.length;
    for (let head = 0; head < nodes.length; head++) {
      for (const [dx, dy] of AROUND) {
        const c = neighbourColumn(nodes[head], dx, dy);
        const j = c < 0 ? -1 : sameCeiling(nodes[head], c);
        if (j < 0 || regionOf[j] >= 0) continue;
        regionOf[j] = regions.length;
        nodes.push(j);
      }
    }
    regions.push(nodes);
  }

  // Alçaktaki tavan yüksektekinden önce basılır, sağlam çıkarsa ona dayanak olur.
  const lowest = regions.map((nodes) => nodes.reduce((z, i) => Math.min(z, bottom[i]), Infinity));
  const order = [...regions.keys()].sort((a, b) => lowest[a] - lowest[b]);
  const sound = new Uint8Array(total);

  const step = (i: number, dx: number, dy: number): number => {
    const c = neighbourColumn(i, dx, dy);
    if (c < 0) return FREE;
    const next = sameCeiling(i, c);
    if (next >= 0 && regionOf[next] === regionOf[i]) return next;
    const z = bottom[i];
    for (let j = start[c]; j < start[c + 1]; j++) {
      if (bottom[j] <= z + 0.02 && top[j] >= z - maxStep && (!open[j] || sound[j])) return ANCHOR;
    }
    return FREE;
  };

  const span = new Float32Array(total).fill(Infinity);
  // En yakın dayanak hücresine olan uzaklık ve ona giden vektör, hücre biriminde.
  const distance = new Float32Array(total).fill(Infinity);
  const offsetX = new Int32Array(total);
  const offsetY = new Int32Array(total);
  const slack = cell / 2;
  const result: Spans = { support: [], area: 0, bridge: 0, reach: 0, floating: 0 };
  let passedBridge = 0;
  let passedReach = 0;

  for (const r of order) {
    const nodes = regions[r];

    for (const { steep, slope } of LINES) {
      const length = cell * Math.hypot(1, slope);
      // Izgara, bu eğimde her hücre tek bir doğruya düşecek biçimde bölünür.
      const move = (i: number, way: 1 | -1) => {
        const c = columnOf[i];
        const at = steep ? Math.floor(c / nx) : c % nx;
        const side = Math.round(slope * (at + way)) - Math.round(slope * at);
        return steep ? step(i, side, way) : step(i, way, side);
      };
      for (const first of nodes) {
        if (move(first, -1) !== ANCHOR) continue;
        const run = [first];
        let next = move(first, 1);
        while (next >= 0) {
          run.push(next);
          next = move(next, 1);
        }
        if (next !== ANCHOR) continue;
        for (const i of run) span[i] = Math.min(span[i], run.length * length);
      }
    }

    // Dönük kenar ızgarada basamaklanır, doğru son bir iki hücrede dışarı kaçar.
    // O hücreler hemen yanlarındaki açıklığı alır.
    for (let pass = 0; pass < 2; pass++) {
      const near = nodes.map((i) => {
        let best = span[i];
        for (const [dx, dy] of AROUND) {
          const j = step(i, dx, dy);
          if (j >= 0) best = Math.min(best, span[j]);
        }
        return best;
      });
      nodes.forEach((i, at) => (span[i] = near[at]));
    }

    const buckets: number[][] = [];
    const bucketOf = (d: number) => Math.floor(d * 4);
    const reachTo = (i: number, x: number, y: number) => {
      const d = Math.fround(Math.hypot(x, y));
      if (d >= distance[i]) return;
      distance[i] = d;
      offsetX[i] = x;
      offsetY[i] = y;
      (buckets[bucketOf(d)] ??= []).push(i);
    };
    for (const i of nodes) {
      for (const [dx, dy] of AROUND) if (step(i, dx, dy) === ANCHOR) reachTo(i, dx, dy);
    }
    const anchored = buckets.length > 0;
    for (let b = 0; b < buckets.length; b++) {
      for (const i of buckets[b] ?? []) {
        if (bucketOf(distance[i]) !== b) continue;
        for (const [dx, dy] of AROUND) {
          const j = step(i, dx, dy);
          if (j >= 0) reachTo(j, offsetX[i] - dx, offsetY[i] - dy);
        }
      }
    }

    const risky: number[] = [];
    for (const i of nodes) {
      const reach = distance[i] * cell;
      const bridged = span[i] <= BRIDGE_LIMIT + slack;
      const short = anchored && reach <= REACH_LIMIT + slack;
      if (bridged) passedBridge = Math.max(passedBridge, span[i]);
      else if (short) passedReach = Math.max(passedReach, reach);
      else risky.push(i);
    }
    if (risky.length * cell * cell < MIN_RISK_AREA) {
      for (const i of nodes) sound[i] = 1;
      continue;
    }
    for (const i of nodes) result.support.push(i);
    result.area += nodes.length * cell * cell;
    if (!anchored) {
      result.floating++;
      continue;
    }
    for (const i of risky) {
      if (span[i] < Infinity) result.bridge = Math.max(result.bridge, span[i]);
      else if (distance[i] < Infinity) result.reach = Math.max(result.reach, distance[i] * cell);
    }
  }

  if (!result.support.length) {
    result.bridge = passedBridge;
    result.reach = passedReach;
  }
  return result;
}
