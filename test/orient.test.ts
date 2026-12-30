import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { rotate, suggestOrientation } from '../src/core/orient.js';
import { parseStl, writeStl } from '../src/core/stl.js';
import { DEFAULT_SETTINGS } from '../src/core/types.js';
import { box, mesh } from './shapes.js';

const mushroom = mesh(box([-4, -4, 0], [4, 4, 21]), box([-20, -20, 20], [20, 20, 25]));

describe('baskı yönü', () => {
  it('mantar biçimli parçayı baş aşağı çevirir', () => {
    const { current, best } = suggestOrientation(mushroom, DEFAULT_SETTINGS);
    expect(current.supportCm3).toBeGreaterThan(25);
    expect(best!.supportCm3).toBe(0);
    expect(best!.contactMm2).toBeCloseTo(1600, -2);
  });

  it('önerdiği açı gerçekten desteksiz basılır', () => {
    const { best } = suggestOrientation(mushroom, DEFAULT_SETTINGS);
    const turned = rotate(mushroom, best!.x, best!.y);
    expect(analyze({ name: 'mantar', triangles: turned }).level).toBe('ok');
  });

  it('düz duran kutuya öneri vermez', () => {
    expect(suggestOrientation(mesh(box([0, 0, 0], [30, 30, 10])), DEFAULT_SETTINGS).best).toBeNull();
  });

  it('yazdığı STL aynen geri okunur', () => {
    expect(parseStl(writeStl(mushroom))).toEqual(mushroom);
  });
});
