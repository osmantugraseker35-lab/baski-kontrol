import { describe, expect, it } from 'vitest';
import { analyze } from '../src/core/analyze.js';
import { BRIDGE_LIMIT, REACH_LIMIT } from '../src/core/checks/spans.js';
import { DEFAULT_SETTINGS, type CheckId, type Settings, type Triangles } from '../src/core/types.js';
import { box, flip, frustum, mesh } from './shapes.js';

function check(triangles: Triangles, settings: Partial<Settings> = {}) {
  const report = analyze({ name: 'test', triangles }, { ...DEFAULT_SETTINGS, ...settings });
  const find = (id: CheckId) => report.findings.find((f) => f.id === id)!;
  const problems = report.findings.filter((f) => f.level !== 'ok').map((f) => f.id);
  return { report, find, problems };
}

describe('sağlam parça', () => {
  it('küpte sorun bulmaz', () => {
    const { report, problems } = check(mesh(box([0, 0, 0], [20, 20, 20])));
    expect(problems).toEqual([]);
    expect(report.level).toBe('ok');
    expect(report.volumeCm3).toBeCloseTo(8, 1);
    expect(report.supportCm3).toBe(0);
  });

  it('havada çizilmiş modeli tablaya indirir', () => {
    expect(check(mesh(box([100, 100, 50], [120, 120, 70]))).problems).toEqual([]);
  });

  it('iç içe geçen iki kutunun hacmini iki kez saymaz', () => {
    const { report, problems } = check(mesh(box([0, 0, 0], [20, 20, 20]), box([10, 0, 0], [30, 20, 20])));
    expect(report.volumeCm3).toBeCloseTo(12, 1);
    expect(problems).toEqual([]);
  });
});

describe('ağ hataları', () => {
  it('eksik üçgenin kenarlarını bulur', () => {
    const { find } = check(mesh(box([0, 0, 0], [20, 20, 20]).slice(0, -9)));
    expect(find('open-edges').level).toBe('error');
    expect(find('open-edges').values.count).toBe(3);
    expect(find('open-edges').segments).toHaveLength(18);
  });

  it('ters çevrilmiş tek üçgeni bulur', () => {
    const shape = box([0, 0, 0], [20, 20, 20]);
    const { find } = check(mesh(flip(shape.slice(0, 9)), shape.slice(9)));
    expect(find('flipped').level).toBe('error');
    expect(find('flipped').values.edges).toBe(3);
  });

  it('tamamı ters çevrilmiş kabuğu bulur', () => {
    const { find } = check(mesh(flip(box([0, 0, 0], [20, 20, 20]))));
    expect(find('flipped').values.shells).toBe(1);
    expect(find('flipped').triangles).toHaveLength(12);
  });

  it('iç boşluğu ters kabuk sanmaz', () => {
    const { report, find } = check(mesh(box([0, 0, 0], [20, 20, 20]), flip(box([5, 5, 5], [15, 15, 15]))));
    expect(find('flipped').level).toBe('ok');
    expect(report.volumeCm3).toBeCloseTo(7, 1);
  });

  it('üç yüzün birleştiği kenarı bulur', () => {
    // Yalnızca bir kenarda değen iki kutu.
    const { find } = check(mesh(box([0, 0, 0], [10, 10, 10]), box([10, 10, 0], [20, 20, 10])));
    expect(find('non-manifold').level).toBe('warn');
    expect(find('non-manifold').values.count).toBe(1);
  });
});

describe('ince duvar', () => {
  const wall = (thickness: number) => mesh(box([0, 0, 0], [30, 30, 2]), box([10, 0, 1], [10 + thickness, 30, 20]));

  it('nozülden ince duvarı hata sayar', () => {
    const { find } = check(wall(0.3));
    expect(find('thin-wall').level).toBe('error');
    expect(find('thin-wall').values.thickness).toBeCloseTo(0.3, 2);
    expect(find('thin-wall').values.area).toBeGreaterThan(400);
  });

  it('tek hatlık duvarda uyarır', () => {
    expect(check(wall(0.6)).find('thin-wall').level).toBe('warn');
  });

  it('kalın duvarı geçirir', () => {
    expect(check(wall(1.2)).find('thin-wall').level).toBe('ok');
  });

  it('yatay yüzeyde nozüle değil katman kalınlığına bakar', () => {
    const plate = (thickness: number) => mesh(box([0, 0, 0], [30, 30, thickness]));
    expect(check(plate(0.5)).find('thin-wall').level).toBe('ok');
    expect(check(plate(0.3)).find('thin-wall').level).toBe('warn');
    expect(check(plate(0.5), { layerHeight: 0.3 }).find('thin-wall').level).toBe('warn');
  });

  it('küçük bir ince bölge için parçayı hatalı saymaz', () => {
    const letter = mesh(box([0, 0, 0], [30, 30, 5]), box([5, 5, 4], [5.3, 11, 6]));
    expect(check(letter).find('thin-wall').level).toBe('warn');
  });

  it('dağınık küçük ince bölgeleri toplayıp hataya çevirmez', () => {
    const fins = [2, 7, 12, 17, 22].map((x) => box([x, 5, 4], [x + 0.3, 11, 6]));
    expect(check(mesh(box([0, 0, 0], [30, 30, 5]), ...fins)).find('thin-wall').level).toBe('warn');
  });

  it('yan yana iki ince parçayı tek duvar olarak ölçer', () => {
    const base = box([0, 0, 0], [20, 20, 2]);
    const joined = mesh(base, box([5, 0, 1], [5.6, 20, 20]), box([5.6, 0, 1], [6.2, 20, 20]));
    expect(check(joined).find('thin-wall').level).toBe('ok');
  });

  it('başka parçanın içine gömülü ince parçayı saymaz', () => {
    const buried = mesh(box([0, 0, 0], [20, 20, 20]), box([5, 5, 5], [5.3, 15, 15]));
    expect(check(buried).find('thin-wall').level).toBe('ok');
  });
});

describe('destek', () => {
  const table = mesh(box([0, 0, 0], [4, 20, 20]), box([0, 0, 19], [24, 20, 23]));

  it('yatay çıkıntının alanını ve destek hacmini ölçer', () => {
    const { report, find } = check(table);
    expect(find('overhang').level).toBe('warn');
    // Ayağın üstüne düşen 4 mm'lik şerit sayılmaz.
    expect(find('overhang').values.area).toBeCloseTo(400, 0);
    expect(find('overhang').values.reach).toBeCloseTo(20, 0);
    expect(report.supportCm3).toBeCloseTo((20 * 20 * 19) / 1000, 0);
  });

  it.each([
    [30, 'ok'],
    [60, 'warn'],
  ] as const)('dikeyden %i derece açılan konide sonuç: %s', (angle, level) => {
    const height = 10;
    const cone = mesh(frustum(10, 10 + height * Math.tan((angle * Math.PI) / 180), height));
    expect(check(cone).find('overhang').level).toBe(level);
  });

  it('açı sınırını ayardan alır', () => {
    const cone = mesh(frustum(10, 10 + 10 * Math.tan(Math.PI / 6), 10));
    expect(check(cone, { overhangAngle: 20 }).find('overhang').level).toBe('warn');
  });

  it('iç içe geçen parçaların gizli alt yüzünü çıkıntı saymaz', () => {
    expect(check(mesh(box([0, 0, 0], [20, 20, 10]), box([5, 5, 5], [15, 15, 20]))).problems).toEqual([]);
  });
});

describe('desteksiz mesafe', () => {
  /** İki ayağın üstünde, açıklığı `gap` mm olan köprü. */
  const bridge = (gap: number) =>
    mesh(box([0, 0, 0], [4, 10, 12]), box([4 + gap, 0, 0], [8 + gap, 10, 12]), box([2, 0, 10], [6 + gap, 10, 12]));
  /** Ayaktan `reach` mm taşan, ucu boşta raf. */
  const ledge = (reach: number) => mesh(box([0, 0, 0], [5, 10, 12]), box([2, 0, 10], [5 + reach, 10, 12]));

  it('kısa köprüde uyarmaz, ölçtüğü açıklığı yazar', () => {
    const { find } = check(bridge(8));
    expect(find('overhang').level).toBe('ok');
    expect(find('overhang').values.bridge).toBeCloseTo(8, 0);
  });

  it('uzun köprüde uyarır', () => {
    const { report, find } = check(bridge(20));
    expect(find('overhang').level).toBe('warn');
    expect(find('overhang').values.bridge).toBeCloseTo(20, 0);
    expect(find('overhang').values.reach).toBe(0);
    expect(report.supportCm3).toBeGreaterThan(1.5);
  });

  it('boşta kalan uzun çıkıntıda uyarır', () => {
    const { find } = check(ledge(6));
    expect(find('overhang').level).toBe('warn');
    expect(find('overhang').values.reach).toBeCloseTo(6, 0);
    expect(find('overhang').values.bridge).toBe(0);
  });

  it.each([
    [BRIDGE_LIMIT - 0.4, 'ok'],
    [BRIDGE_LIMIT + 0.6, 'warn'],
  ])('%f mm köprüde sonuç: %s', (gap, level) => {
    expect(check(bridge(gap)).find('overhang').level).toBe(level);
  });

  it.each([
    [REACH_LIMIT - 0.4, 'ok'],
    [REACH_LIMIT + 0.6, 'warn'],
  ])('%f mm boşta çıkıntıda sonuç: %s', (reach, level) => {
    expect(check(ledge(reach)).find('overhang').level).toBe(level);
  });

  it('altında dayanağı olmayan adayı uyarır', () => {
    const hook = mesh(box([0, 0, 0], [5, 5, 30]), box([0, 0, 26], [25, 5, 30]), box([20, 0, 12], [25, 5, 27]));
    const { find } = check(hook);
    expect(find('overhang').level).toBe('warn');
    expect(find('overhang').values.floating).toBe(1);
  });
});

describe('havada kalan bölgeler', () => {
  it('gövdeye değmeyen parçayı kopuk sayar', () => {
    const { find } = check(mesh(box([0, 0, 0], [20, 20, 5]), box([5, 5, 10], [10, 10, 15])));
    expect(find('detached').level).toBe('error');
    expect(find('detached').values.count).toBe(1);
    expect(find('detached').values.volume).toBeCloseTo(125, -1);
    expect(find('detached').triangles).toHaveLength(12);
    expect(find('islands').level).toBe('ok');
  });

  it('yukarıdan sarkan dişi ada sayar', () => {
    const hook = mesh(box([0, 0, 0], [5, 5, 30]), box([0, 0, 26], [25, 5, 30]), box([20, 0, 12], [25, 5, 27]));
    const { find } = check(hook);
    expect(find('islands').values).toMatchObject({ count: 1 });
    expect(find('islands').values.lowest).toBeCloseTo(12, 2);
    expect(find('detached').level).toBe('ok');
  });

  it('gövdeden çıkan kolu ada saymaz', () => {
    expect(check(mesh(box([0, 0, 0], [5, 5, 30]), box([0, 0, 20], [25, 5, 30]))).find('islands').level).toBe('ok');
  });
});

describe('tabla', () => {
  it('sığmayan parçanın ölçeğini hesaplar', () => {
    const { find } = check(mesh(box([0, 0, 0], [440, 20, 20])), { bed: { x: 220, y: 20, z: 250 } });
    expect(find('bed-fit').level).toBe('error');
    expect(find('bed-fit').values.scale).toBeCloseTo(50, 0);
  });

  it('çapraz konunca sığan parça için açı önerir', () => {
    const { find } = check(mesh(box([0, 0, 0], [250, 10, 10])));
    expect(find('bed-fit').level).toBe('warn');
    expect(find('bed-fit').values.angle).toBeGreaterThan(20);
  });

  it('metre olarak dışa aktarılmış modeli yakalar', () => {
    expect(check(mesh(box([0, 0, 0], [0.2, 0.1, 0.05]))).find('scale').level).toBe('warn');
  });

  it('küçük tabanlı uzun parçada uyarır', () => {
    expect(check(mesh(box([0, 0, 0], [3, 3, 60]))).find('bed-contact').level).toBe('warn');
  });
});
