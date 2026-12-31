import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { box, mesh } from './shapes.js';

const turn = (p: Float32Array, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return p.map((value, i) => {
    if (i % 3 === 2) return value;
    return i % 3 === 0 ? value * Math.cos(a) - p[i + 1] * Math.sin(a) : p[i - 1] * Math.sin(a) + value * Math.cos(a);
  });
};
const bridge = (gap: number, width: number) =>
  mesh(box([0, 0, 0], [5, width, 10]), box([5 + gap, 0, 0], [10 + gap, width, 10]), box([0, 0, 10], [10 + gap, width, 12]));
const ledge = (reach: number) => mesh(box([0, 0, 0], [5, 20, 10]), box([0, 0, 10], [5 + reach, 20, 12]));
const level = (p: Float32Array) => analyze({ name: 't', triangles: p }).findings.find((f) => f.id === 'overhang')!.level;

describe('köprü ve çıkıntı dönüşten bağımsız', () => {
  const angles = [...Array.from({ length: 36 }, (_, i) => i * 5), 22.5];
  it.each([
    ['8 x 2 mm köprü', bridge(8, 2), 'ok'],
    ['8 x 20 mm köprü', bridge(8, 20), 'ok'],
    ['14 mm köprü', bridge(14, 8), 'warn'],
    ['1,8 mm konsol', ledge(1.8), 'ok'],
    ['2,5 mm konsol', ledge(2.5), 'warn'],
  ])('%s', (_, shape, wanted) => {
    expect(angles.filter((angle) => level(turn(shape, angle)) !== wanted)).toEqual([]);
  }, 60_000);
});
