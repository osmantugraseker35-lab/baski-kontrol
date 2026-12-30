import { checkBedContact, checkBedFit, checkScale } from './checks/fit.js';
import { checkFlipped, checkNonManifold, checkOpenEdges } from './checks/mesh.js';
import { checkFloating, checkOverhang } from './checks/support.js';
import { checkThinWalls } from './checks/walls.js';
import { buildColumns, contactArea, solidVolume } from './columns.js';
import { buildTopology, findShells } from './topology.js';
import { DEFAULT_SETTINGS, type Level, type Part, type Report, type Settings, type Triangles } from './types.js';

export function analyze(part: Part, settings: Settings = DEFAULT_SETTINGS): Report {
  const p = dropToBed(part.triangles);
  const size = sizeOf(p);
  const topology = buildTopology(p);
  const columns = buildColumns(p, topology, settings.nozzle / 2);
  const { shellOf } = findShells(topology.edges);
  const { detached, islands } = checkFloating(p, shellOf, columns, settings);
  const { finding: overhang, supportMm3 } = checkOverhang(p, topology, columns, settings);

  const findings = [
    checkScale(size),
    checkBedFit(p, size.z, settings),
    checkOpenEdges(p, topology),
    checkNonManifold(p, topology),
    checkFlipped(p, topology),
    checkThinWalls(p, topology, settings),
    detached,
    islands,
    overhang,
    checkBedContact(contactArea(columns, settings.layerHeight), size.z),
  ];
  return {
    name: part.name,
    triangleCount: p.length / 9,
    size,
    volumeCm3: solidVolume(columns) / 1000,
    supportCm3: supportMm3 / 1000,
    level: worst(findings.map((f) => f.level)),
    findings,
  };
}

export function worst(levels: Level[]): Level {
  if (levels.includes('error')) return 'error';
  return levels.includes('warn') ? 'warn' : 'ok';
}

/** Parçayı tablaya oturtur ve X/Y'de ortalar. */
export function dropToBed(triangles: Triangles): Triangles {
  const { min, max } = bounds(triangles);
  const dx = (min[0] + max[0]) / 2;
  const dy = (min[1] + max[1]) / 2;
  const out = new Float32Array(triangles.length);
  for (let i = 0; i < out.length; i += 3) {
    out[i] = triangles[i] - dx;
    out[i + 1] = triangles[i + 1] - dy;
    out[i + 2] = triangles[i + 2] - min[2];
  }
  return out;
}

function sizeOf(triangles: Triangles): { x: number; y: number; z: number } {
  const { min, max } = bounds(triangles);
  return { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] };
}

function bounds(triangles: Triangles): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < triangles.length; i++) {
    const k = i % 3;
    if (triangles[i] < min[k]) min[k] = triangles[i];
    if (triangles[i] > max[k]) max[k] = triangles[i];
  }
  return { min, max };
}
