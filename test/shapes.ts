import type { Triangles } from '../src/core/types.js';

type Vec = [number, number, number];

/** Köşeleri dışarı bakan kapalı kutu. */
export function box([x0, y0, z0]: Vec, [x1, y1, z1]: Vec): number[] {
  const quad = (a: Vec, b: Vec, c: Vec, d: Vec) => [...a, ...b, ...c, ...a, ...c, ...d];
  return [
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
    ...quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]),
    ...quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]),
  ];
}

/** Altta r0, üstte r1 yarıçaplı kesik koni. */
export function frustum(r0: number, r1: number, height: number, sides = 64): number[] {
  const out: number[] = [];
  const at = (r: number, i: number, z: number): Vec => {
    const a = (2 * Math.PI * (i % sides)) / sides;
    return [r * Math.cos(a), r * Math.sin(a), z];
  };
  for (let i = 0; i < sides; i++) {
    out.push(...at(r0, i, 0), ...at(r0, i + 1, 0), ...at(r1, i + 1, height));
    out.push(...at(r0, i, 0), ...at(r1, i + 1, height), ...at(r1, i, height));
    out.push(0, 0, 0, ...at(r0, i + 1, 0), ...at(r0, i, 0));
    out.push(0, 0, height, ...at(r1, i, height), ...at(r1, i + 1, height));
  }
  return out;
}

export function flip(shape: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < shape.length; i += 9) {
    out.push(...shape.slice(i, i + 3), ...shape.slice(i + 6, i + 9), ...shape.slice(i + 3, i + 6));
  }
  return out;
}

export function mesh(...shapes: number[][]): Triangles {
  return Float32Array.from(shapes.flat());
}

export function binaryStl(triangles: Triangles, header = ''): Uint8Array {
  const count = triangles.length / 9;
  const data = new Uint8Array(84 + count * 50);
  data.set(new TextEncoder().encode(header).subarray(0, 80));
  const view = new DataView(data.buffer);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    for (let i = 0; i < 9; i++) view.setFloat32(84 + t * 50 + 12 + i * 4, triangles[t * 9 + i], true);
  }
  return data;
}

export function asciiStl(triangles: Triangles): Uint8Array {
  const lines = ['solid test'];
  for (let t = 0; t < triangles.length; t += 9) {
    lines.push('facet normal 0 0 0', 'outer loop');
    for (let v = 0; v < 9; v += 3) lines.push(`vertex ${triangles.subarray(t + v, t + v + 3).join(' ')}`);
    lines.push('endloop', 'endfacet');
  }
  lines.push('endsolid test');
  return new TextEncoder().encode(lines.join('\n'));
}
