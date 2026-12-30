import { LoadError } from './errors.js';
import { triangleCross } from './topology.js';
import type { Triangles } from './types.js';

const HEADER = 84;
const RECORD = 50;

export function parseStl(data: Uint8Array): Triangles {
  if (isBinary(data)) return parseBinary(data);
  const text = new TextDecoder().decode(data);
  if (/^\s*solid\b/i.test(text)) return parseAscii(text);
  throw new LoadError('stl-broken');
}

// İkili dosyalar da "solid" ile başlayabildiği için başlığa değil boyuta bakılır.
function isBinary(data: Uint8Array): boolean {
  if (data.length < HEADER) return false;
  const count = new DataView(data.buffer, data.byteOffset).getUint32(80, true);
  return count > 0 && data.length >= HEADER + count * RECORD && !looksAscii(data, count);
}

function looksAscii(data: Uint8Array, count: number): boolean {
  if (data.length === HEADER + count * RECORD) return false;
  const head = new TextDecoder().decode(data.subarray(0, 512));
  return /^\s*solid\b/i.test(head) && /\bfacet\b/i.test(head);
}

function parseBinary(data: Uint8Array): Triangles {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint32(80, true);
  const out = new Float32Array(count * 9);
  for (let t = 0; t < count; t++) {
    const base = HEADER + t * RECORD + 12;
    for (let i = 0; i < 9; i++) out[t * 9 + i] = view.getFloat32(base + i * 4, true);
  }
  return assertFinite(out);
}

function parseAscii(text: string): Triangles {
  const values: number[] = [];
  const vertex = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
  for (let m = vertex.exec(text); m; m = vertex.exec(text)) {
    values.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (values.length === 0 || values.length % 9 !== 0) {
    throw new LoadError('stl-broken');
  }
  return assertFinite(Float32Array.from(values));
}

function assertFinite(values: Float32Array): Float32Array {
  if (!values.every(Number.isFinite)) throw new LoadError('stl-broken');
  return values;
}

export function writeStl(triangles: Triangles): Uint8Array<ArrayBuffer> {
  const count = triangles.length / 9;
  const out = new Uint8Array(HEADER + count * RECORD);
  const view = new DataView(out.buffer);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const base = HEADER + t * RECORD;
    const n = triangleCross(triangles, t);
    const length = Math.hypot(n[0], n[1], n[2]) || 1;
    for (let k = 0; k < 3; k++) view.setFloat32(base + k * 4, n[k] / length, true);
    for (let i = 0; i < 9; i++) view.setFloat32(base + 12 + i * 4, triangles[t * 9 + i], true);
  }
  return out;
}
