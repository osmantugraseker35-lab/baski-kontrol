import { expect, test } from 'vitest';
import { surfaceArea, usage } from '../src/core/material.js';

const spool = { material: 'PLA', infill: 15, price: 600 } as const;

test('üçgenin alanı', () => {
  expect(surfaceArea(new Float32Array([0, 0, 0, 3, 0, 0, 0, 4, 0]))).toBeCloseTo(6);
});

test('20 mm küp yaklaşık 4 gram PLA', () => {
  const { grams, metres, cost } = usage(8, 2400, 0.4, spool);
  expect(grams).toBeGreaterThan(3.4);
  expect(grams).toBeLessThan(4.4);
  expect(cost).toBeCloseTo(grams * 0.6);
  expect(metres).toBeCloseTo((grams / 1.24 / (Math.PI * 0.0875 ** 2)) / 100);
});

test('ince parça tamamen kabuktur, hacminden fazla malzeme gitmez', () => {
  expect(usage(1, 10_000, 0.4, spool).grams).toBeCloseTo(1.24);
  expect(usage(8, 2400, 0.4, { ...spool, infill: 100 }).grams).toBeCloseTo(8 * 1.24);
});
