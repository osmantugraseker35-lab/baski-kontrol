import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { loadParts } from '../src/core/load.js';
import { asciiStl, binaryStl, box, mesh } from './shapes.js';

const cube = mesh(box([0, 0, 0], [10, 10, 10]));

describe('STL', () => {
  it('ikili dosyayı okur', () => {
    const [part] = loadParts('C:\\maket\\küp.STL', binaryStl(cube));
    expect(part.name).toBe('küp');
    expect(part.triangles).toEqual(cube);
  });

  it('metin dosyasını okur', () => {
    expect(loadParts('a.stl', asciiStl(cube))[0].triangles).toEqual(cube);
  });

  it('"solid" ile başlayan ikili dosyayı metin sanmaz', () => {
    expect(loadParts('a.stl', binaryStl(cube, 'solid facet'))[0].triangles).toEqual(cube);
  });

  it('yarım kalmış dosyayı reddeder', () => {
    expect(() => loadParts('a.stl', binaryStl(cube).subarray(0, 300))).toThrow('stl-broken');
  });

  it('tanımadığı uzantıyı reddeder', () => {
    expect(() => loadParts('a.obj', new Uint8Array(200))).toThrow('unsupported');
  });
});

const RELS = `<?xml version="1.0"?><Relationships>
  <Relationship Target="/Metadata/thumbnail.png" Id="r0" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>
  <Relationship Target="/3D/3dmodel.model" Id="r1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

/** Kenarı 1 birim olan dik üçgen piramit. */
const PYRAMID = `<mesh><vertices>
  <vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="0" y="0" z="1"/>
</vertices><triangles>
  <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/>
  <triangle v1="1" v2="2" v3="3"/><triangle v1="2" v2="0" v3="3"/>
</triangles></mesh>`;

function threemf(resources: string, build: string, unit = 'millimeter', extra: Record<string, string> = {}): Uint8Array {
  const model = `<?xml version="1.0"?><model unit="${unit}" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
    <resources>${resources}</resources><build>${build}</build></model>`;
  const files = { '_rels/.rels': RELS, '3D/3dmodel.model': model, ...extra };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}

const maxOf = (triangles: Float32Array, axis: number) => Math.max(...triangles.filter((_, i) => i % 3 === axis));

function signedVolume(p: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9);
    sum += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return sum / 6;
}

describe('3MF', () => {
  it('nesne adını ve yerleşimi okur', () => {
    const parts = loadParts(
      'tabla.3mf',
      threemf(
        `<object id="1" name="Kanat &amp; kuyruk" type="model">${PYRAMID}</object>`,
        '<item objectid="1" transform="2 0 0 0 1 0 0 0 1 5 0 0"/><item objectid="1"/>',
      ),
    );
    expect(parts.map((p) => p.name)).toEqual(['Kanat & kuyruk', 'Kanat & kuyruk']);
    expect(maxOf(parts[0].triangles, 0)).toBe(7);
    expect(maxOf(parts[1].triangles, 0)).toBe(1);
  });

  it('birimi milimetreye çevirir', () => {
    const [part] = loadParts('a.3mf', threemf(`<object id="1">${PYRAMID}</object>`, '<item objectid="1"/>', 'inch'));
    expect(maxOf(part.triangles, 2)).toBeCloseTo(25.4, 4);
  });

  it('bileşen dönüşümlerini sırayla uygular', () => {
    const [part] = loadParts(
      'a.3mf',
      threemf(
        `<object id="1">${PYRAMID}</object>
         <object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></components></object>`,
        '<item objectid="2" transform="3 0 0 0 3 0 0 0 3 0 0 0"/>',
      ),
    );
    expect(maxOf(part.triangles, 0)).toBe(33);
  });

  it('ayrı dosyadaki nesneyi izler (Bambu Studio düzeni)', () => {
    const sub = `<model unit="millimeter"><resources><object id="7">${PYRAMID}</object></resources><build/></model>`;
    const [part] = loadParts(
      'a.3mf',
      threemf(
        '<object id="1"><components><component p:path="/3D/Objects/a.model" objectid="7"/></components></object>',
        '<item objectid="1"/>',
        'millimeter',
        { '3D/Objects/a.model': sub },
      ),
    );
    expect(part.triangles.length).toBe(36);
  });

  it('aynalanan parçanın yüzeylerini dışa bakar tutar', () => {
    const [part] = loadParts(
      'a.3mf',
      threemf(`<object id="1">${PYRAMID}</object>`, '<item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/>'),
    );
    expect(signedVolume(part.triangles)).toBeCloseTo(1 / 6, 5);
  });

  it('PrusaSlicer değiştirici hacimlerini atlar', () => {
    const config = `<config><object id="1">
      <volume firstid="0" lastid="2"><metadata type="volume" key="volume_type" value="ModelPart"/></volume>
      <volume firstid="3" lastid="3"><metadata type="volume" key="volume_type" value="ParameterModifier"/></volume>
    </object></config>`;
    const [part] = loadParts(
      'a.3mf',
      threemf(`<object id="1">${PYRAMID}</object>`, '<item objectid="1"/>', 'millimeter', {
        'Metadata/Slic3r_PE_model.config': config,
      }),
    );
    expect(part.triangles.length).toBe(27);
  });

  it('zip olmayan dosyayı reddeder', () => {
    expect(() => loadParts('a.3mf', new Uint8Array(200))).toThrow('3mf-zip');
  });
});
