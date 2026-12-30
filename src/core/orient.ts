import { dropToBed } from './analyze.js';
import { checkBedContact, checkBedFit } from './checks/fit.js';
import { checkOverhang } from './checks/support.js';
import { buildColumns, contactArea } from './columns.js';
import { buildTopology, triangleCross, type Topology } from './topology.js';
import type { Settings, Triangles } from './types.js';

/** Önce X, sonra Y ekseninde derece. Dilimleyicilerin döndürme kutularıyla aynı sıra. */
export interface Orientation {
  x: number;
  y: number;
  supportCm3: number;
  contactMm2: number;
  height: number;
}

const CANDIDATES = 14;

/**
 * Parçanın büyük düz yüzeylerini tek tek tablaya yatırıp en az destek isteyen
 * duruşu seçer. Şimdiki duruştan belirgin iyi değilse öneri vermez.
 */
export function suggestOrientation(
  triangles: Triangles,
  settings: Settings,
): { current: Orientation; best: Orientation | null } {
  const topology = buildTopology(triangles);
  const current = evaluate(triangles, topology, 0, 0, settings);
  let best = current;
  for (const [x, y] of candidates(triangles)) {
    const next = evaluate(triangles, topology, x, y, settings);
    if (next.cost < best.cost) best = next;
  }
  const worthIt = current.cost - best.cost > Math.max(100, current.cost * 0.2);
  return { current: strip(current), best: worthIt ? strip(best) : null };
}

export function rotate(p: Triangles, xDegrees: number, yDegrees: number): Triangles {
  const a = (xDegrees * Math.PI) / 180;
  const b = (yDegrees * Math.PI) / 180;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1] * ca - p[i + 2] * sa;
    const z = p[i + 1] * sa + p[i + 2] * ca;
    out[i] = p[i] * cb + z * sb;
    out[i + 1] = y;
    out[i + 2] = -p[i] * sb + z * cb;
  }
  return out;
}

function evaluate(p: Triangles, topology: Topology, x: number, y: number, settings: Settings) {
  const turned = dropToBed(rotate(p, x, y));
  let height = 0, width = 0;
  for (let i = 0; i < turned.length; i += 3) {
    width = Math.max(width, Math.abs(turned[i]), Math.abs(turned[i + 1]));
    height = Math.max(height, turned[i + 2]);
  }
  // Duruşları kıyaslamak için kaba ızgara yeterli.
  const columns = buildColumns(turned, topology, Math.max(settings.nozzle, (width * 2) / 160));
  const { finding, supportMm3 } = checkOverhang(turned, topology, columns, settings);
  const contactMm2 = contactArea(columns, settings.layerHeight);
  let cost = supportMm3 + finding.values.area * 0.5;
  if (checkBedContact(contactMm2, height).level !== 'ok') cost += 1e5;
  if (checkBedFit(turned, height, settings).level === 'error') cost += 1e7;
  return { x, y, supportCm3: supportMm3 / 1000, contactMm2, height, cost };
}

function strip({ x, y, supportCm3, contactMm2, height }: Orientation): Orientation {
  return { x, y, supportCm3, contactMm2, height };
}

function candidates(p: Triangles): [number, number][] {
  const bins = new Map<string, { n: number[]; area: number }>();
  for (let t = 0; t < p.length / 9; t++) {
    const n = triangleCross(p, t);
    const area = Math.hypot(n[0], n[1], n[2]);
    if (area < 1e-9) continue;
    const key = n.map((v) => Math.round((v / area) * 12)).join();
    const bin = bins.get(key) ?? { n: [0, 0, 0], area: 0 };
    n.forEach((v, k) => (bin.n[k] += v));
    bin.area += area;
    bins.set(key, bin);
  }
  const faces = [...bins.values()].sort((a, b) => b.area - a.area).slice(0, CANDIDATES);
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]];
  const chosen: number[][] = [];
  for (const n of [...faces.map((f) => f.n), ...axes]) {
    const length = Math.hypot(...n);
    if (length < 1e-9) continue;
    const unit = n.map((v) => v / length);
    if (chosen.every((c) => c[0] * unit[0] + c[1] * unit[1] + c[2] * unit[2] < 0.999)) chosen.push(unit);
  }
  return chosen.map(turnDown);
}

/** Verilen yönü tablaya (-Z) baktıran döndürme. */
function turnDown([x, y, z]: number[]): [number, number] {
  const r = Math.hypot(y, z);
  const a = r < 1e-6 ? 0 : Math.atan2(-y, -z);
  const b = Math.atan2(x, r);
  const degrees = (v: number) => {
    const d = Math.round((v * 1800) / Math.PI) / 10;
    return d === -180 ? 180 : d + 0;
  };
  return [degrees(a), degrees(b)];
}
