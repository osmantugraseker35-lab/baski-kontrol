import { describe, expect, it } from 'vitest';
import { run } from '../src/cli/run.js';
import { binaryStl, box, mesh } from './shapes.js';

const files: Record<string, Uint8Array> = {
  'kup.stl': binaryStl(mesh(box([0, 0, 0], [20, 20, 20]))),
  'kopuk.stl': binaryStl(mesh(box([0, 0, 0], [20, 20, 5]), box([5, 5, 10], [10, 10, 15]))),
  'bozuk.stl': new Uint8Array(10),
};

async function cli(...argv: string[]) {
  let out = '';
  let err = '';
  const code = await run(argv, {
    read: async (path) => {
      if (!files[path]) throw new Error('dosya bulunamadı');
      return { name: path, data: files[path] };
    },
    out: (text) => (out += `${text}\n`),
    err: (text) => (err += `${text}\n`),
    color: false,
  });
  return { code, out, err };
}

describe('komut satırı', () => {
  it('sağlam dosyada 0 döner', async () => {
    const { code, out } = await cli('kup.stl');
    expect(code).toBe(0);
    expect(out).toContain('Baskıya hazır');
  });

  it('hatalı dosyada 1 döner ve nedenini yazar', async () => {
    const { code, out } = await cli('kup.stl', 'kopuk.stl');
    expect(code).toBe(1);
    expect(out).toContain('Kopuk parça: 1 parça gövdeye değmiyor');
  });

  it('okunamayan dosyada 2 döner, kalanları yine kontrol eder', async () => {
    const { code, out, err } = await cli('bozuk.stl', 'yok.stl', 'kup.stl');
    expect(code).toBe(2);
    expect(err).toMatch(/bozuk\.stl: STL okunamadı/);
    expect(err).toMatch(/yok\.stl: dosya bulunamadı/);
    expect(out).toContain('kup');
  });

  it('JSON çıktısı ayrıştırılabilir', async () => {
    const [report] = JSON.parse((await cli('kopuk.stl', '--json', '--dil', 'en')).out);
    expect(report).toMatchObject({ file: 'kopuk.stl', level: 'error', triangleCount: 24 });
    expect(report.findings.find((f: { id: string }) => f.id === 'detached').title).toBe('Loose parts');
  });

  it('yazıcı seçimi baskı alanını değiştirir', async () => {
    expect((await cli('kup.stl', '--tabla', '10x10x10')).code).toBe(1);
    expect((await cli('kup.stl', '--yazici', 'a1mini')).code).toBe(0);
  });

  it.each([[[]], [['kup.stl', '--nozul', '9']], [['kup.stl', '--tabla', '20x20']], [['kup.stl', '--yok']]])(
    'geçersiz kullanımda 2 döner: %j',
    async (argv) => {
      const { code, err } = await cli(...argv);
      expect(code).toBe(2);
      expect(err).toContain('Kullanım');
    },
  );
});
