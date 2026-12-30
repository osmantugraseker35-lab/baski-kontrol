import { LoadError } from './errors.js';
import { parseStl } from './stl.js';
import { parse3mf } from './threemf.js';
import type { Part } from './types.js';

export function loadParts(fileName: string, data: Uint8Array): Part[] {
  const base = fileName.replace(/^.*[\\/]/, '');
  // 3MF bir zip arşividir, uzantısı değiştirilmiş olsa da "PK" ile başlar.
  if (data[0] === 0x50 && data[1] === 0x4b) return parse3mf(data);
  if (/\.3mf$/i.test(base)) throw new LoadError('3mf-zip');
  if (/\.stl$/i.test(base)) return [{ name: base.replace(/\.stl$/i, ''), triangles: parseStl(data) }];
  throw new LoadError('unsupported');
}
