import { strFromU8, unzipSync } from 'fflate';
import { LoadError } from './errors.js';
import type { Part, Triangles } from './types.js';

const UNIT_MM: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};

/** 3MF dönüşümü: 4x3 satır düzeni, son satır öteleme. */
type Matrix = number[];
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

interface MeshObject {
  name: string;
  printable: boolean;
  triangles: Triangles | null;
  components: { path: string; id: string; matrix: Matrix }[];
}

interface Model {
  scale: number;
  objects: Map<string, MeshObject>;
  items: { path: string; id: string; matrix: Matrix }[];
}

export function parse3mf(data: Uint8Array): Part[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, { filter: (f) => /\.(model|rels|config)$/i.test(f.name) });
  } catch {
    throw new LoadError('3mf-zip');
  }

  const rootPath = findRootModel(files);
  const models = new Map<string, Model>();
  const load = (path: string): Model => {
    const cached = models.get(path);
    if (cached) return cached;
    const file = files[path];
    if (!file) throw new LoadError('3mf-broken');
    const model = parseModel(strFromU8(file), path);
    models.set(path, model);
    return model;
  };

  const root = load(rootPath);
  dropModifiers(root, files['Metadata/Slic3r_PE_model.config']);

  const parts: Part[] = [];
  for (const item of root.items) {
    const object = load(item.path).objects.get(item.id);
    if (!object?.printable) continue;
    const chunks: Triangles[] = [];
    collect(load, item.path, item.id, item.matrix, chunks, 0);
    const triangles = concat(chunks);
    if (triangles.length === 0) continue;
    if (root.scale !== 1) for (let i = 0; i < triangles.length; i++) triangles[i] *= root.scale;
    parts.push({ name: object.name || `Parça ${parts.length + 1}`, triangles });
  }
  if (parts.length === 0) throw new LoadError('3mf-empty');
  return parts;
}

function findRootModel(files: Record<string, Uint8Array>): string {
  const rels = files['_rels/.rels'];
  if (rels) {
    for (const tag of tags(strFromU8(rels), 'Relationship')) {
      if (tag.attrs.Type?.endsWith('/3dmodel') && tag.attrs.Target) return clean(tag.attrs.Target);
    }
  }
  const fallback = Object.keys(files).find((name) => name.endsWith('.model'));
  if (!fallback) throw new LoadError('3mf-broken');
  return fallback;
}

function parseModel(xml: string, path: string): Model {
  const modelTag = first(xml, 'model');
  const unit = modelTag?.attrs.unit ?? 'millimeter';
  const scale = UNIT_MM[unit];
  if (!scale) throw new LoadError('3mf-unit');

  const objects = new Map<string, MeshObject>();
  for (const { attrs, body } of blocks(xml, 'object')) {
    const type = attrs.type ?? 'model';
    objects.set(attrs.id, {
      name: decode(attrs.name ?? ''),
      printable: type === 'model' || type === 'solidsupport',
      triangles: parseMesh(body),
      components: [...tags(body, 'component')].map(({ attrs: c }) => ({
        path: c['p:path'] ? clean(c['p:path']) : path,
        id: c.objectid,
        matrix: parseMatrix(c.transform),
      })),
    });
  }

  const build = blocks(xml, 'build').next().value?.body ?? '';
  const items = [...tags(build, 'item')]
    .filter(({ attrs }) => attrs.printable !== '0')
    .map(({ attrs }) => ({
      path: attrs['p:path'] ? clean(attrs['p:path']) : path,
      id: attrs.objectid,
      matrix: parseMatrix(attrs.transform),
    }));
  return { scale, objects, items };
}

function parseMesh(xml: string): Triangles | null {
  const vertices: number[] = [];
  for (const { attrs } of tags(xml, 'vertex')) {
    vertices.push(Number(attrs.x), Number(attrs.y), Number(attrs.z));
  }
  if (vertices.length === 0) return null;
  const out: number[] = [];
  for (const { attrs } of tags(xml, 'triangle')) {
    for (const key of ['v1', 'v2', 'v3']) {
      const v = Number(attrs[key]) * 3;
      if (!(v >= 0 && v < vertices.length)) throw new LoadError('3mf-broken');
      out.push(vertices[v], vertices[v + 1], vertices[v + 2]);
    }
  }
  if (!out.every(Number.isFinite)) throw new LoadError('3mf-broken');
  return Float32Array.from(out);
}

/**
 * PrusaSlicer değiştirici ve destek hacimlerini parçayla aynı ağa yazar, hangi
 * üçgenlerin onlara ait olduğunu ayrı bir config dosyasında tutar.
 */
function dropModifiers(model: Model, config: Uint8Array | undefined): void {
  if (!config) return;
  for (const { attrs, body } of blocks(strFromU8(config), 'object')) {
    const object = model.objects.get(attrs.id);
    if (!object?.triangles) continue;
    const keep: Triangles[] = [];
    let dropped = false;
    for (const volume of blocks(body, 'volume')) {
      const type = [...tags(volume.body, 'metadata')].find(({ attrs: a }) => a.key === 'volume_type')?.attrs.value;
      if (type && type !== 'ModelPart') {
        dropped = true;
        continue;
      }
      keep.push(object.triangles.subarray(Number(volume.attrs.firstid) * 9, (Number(volume.attrs.lastid) + 1) * 9));
    }
    if (dropped) object.triangles = concat(keep);
  }
}

function collect(
  load: (path: string) => Model,
  path: string,
  id: string,
  matrix: Matrix,
  out: Triangles[],
  depth: number,
): void {
  if (depth > 16) throw new LoadError('3mf-broken');
  const object = load(path).objects.get(id);
  if (!object) throw new LoadError('3mf-broken');
  if (object.triangles) out.push(transform(object.triangles, matrix));
  for (const c of object.components) collect(load, c.path, c.id, multiply(c.matrix, matrix), out, depth + 1);
}

function parseMatrix(text: string | undefined): Matrix {
  if (!text) return IDENTITY;
  const m = text.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || !m.every(Number.isFinite)) throw new LoadError('3mf-broken');
  return m;
}

/** Önce a, sonra b uygulanır. */
function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Array<number>(12);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0);
    }
  }
  return out;
}

function transform(src: Triangles, m: Matrix): Triangles {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    const x = src[i], y = src[i + 1], z = src[i + 2];
    out[i] = x * m[0] + y * m[3] + z * m[6] + m[9];
    out[i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
    out[i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
  }
  // Aynalama köşe sırasını ters çevirir, yüzeyler içeri bakmasın diye düzeltilir.
  const det =
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  if (det < 0) {
    for (let t = 0; t < out.length; t += 9) {
      for (let k = 0; k < 3; k++) {
        const tmp = out[t + 3 + k];
        out[t + 3 + k] = out[t + 6 + k];
        out[t + 6 + k] = tmp;
      }
    }
  }
  return out;
}

function concat(chunks: Triangles[]): Triangles {
  const out = new Float32Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

// Node'da DOMParser yok. 3MF'in kullandığı düz etiketler için küçük bir tarayıcı yetiyor.
type Attrs = Record<string, string>;

function parseAttrs(text: string): Attrs {
  const attrs: Attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(text); m; m = re.exec(text)) attrs[m[1]] = m[2] ?? m[3];
  return attrs;
}

function* tags(xml: string, name: string): Generator<{ attrs: Attrs }> {
  const re = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?/?>`, 'g');
  for (let m = re.exec(xml); m; m = re.exec(xml)) yield { attrs: parseAttrs(m[1] ?? '') };
}

function first(xml: string, name: string): { attrs: Attrs } | undefined {
  return tags(xml, name).next().value ?? undefined;
}

function* blocks(xml: string, name: string): Generator<{ attrs: Attrs; body: string }> {
  const open = new RegExp(`<((?:\\w+:)?${name})(\\s[^>]*?)?(/?)>`, 'g');
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    if (m[3]) {
      yield { attrs: parseAttrs(m[2] ?? ''), body: '' };
      continue;
    }
    const end = xml.indexOf(`</${m[1]}>`, open.lastIndex);
    if (end < 0) throw new LoadError('3mf-broken');
    yield { attrs: parseAttrs(m[2] ?? ''), body: xml.slice(open.lastIndex, end) };
    open.lastIndex = end;
  }
}

function decode(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(Number(dec));
    return named[name] ?? all;
  });
}

function clean(path: string): string {
  return path.replace(/^\/+/, '');
}
