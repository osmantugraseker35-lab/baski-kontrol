import { beforeAll, expect, it, vi } from 'vitest';

/** main.ts'in dokunduğu kadarıyla bir sayfa. */
function element(): any {
  const node: any = {
    textContent: '', value: '', hidden: false, disabled: false, dataset: {}, children: [] as any[],
    options: [] as any[],
    append(...items: any[]) {
      node.children.push(...items);
      node.options.push(...items);
    },
    replaceChildren(...items: any[]) {
      node.children = items;
    },
    elements: { namedItem: () => element() },
    setAttribute() {},
    checkValidity: () => true,
    focus() {},
    closest: () => null,
  };
  return node;
}
const page = new Map<string, any>();
const $ = (id: string) => page.get(id) ?? page.set(id, element()).get(id);

const workers: any[] = [];
vi.mock('../src/web/worker.ts?worker&inline', () => ({
  default: class {
    sent: any[] = [];
    onmessage: any;
    onerror: any;
    constructor() {
      workers.push(this);
    }
    postMessage(request: any) {
      this.sent.push(request);
    }
    terminate() {}
  },
}));
vi.mock('../src/web/viewer.js', () => ({
  Viewer: class {
    setBed() {}
    setModel() {}
    setFindings() {}
    showAll() {}
    select() {}
  },
}));

const file = (name: string) => ({ name, arrayBuffer: async () => new ArrayBuffer(8) });
const open = (...names: string[]) => {
  $('file').files = names.map(file);
  $('file').onchange();
};
const names = () => $('batch-list').children.map((row: any) => row.children[0].children[0].textContent);

beforeAll(async () => {
  vi.useFakeTimers();
  Object.assign(globalThis, {
    document: { getElementById: $, createElement: element, querySelector: () => null, activeElement: null, documentElement: element() },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    dispatchEvent() {},
    scrollTo() {},
    Option: class {
      textContent: string;
      constructor(text = '') {
        this.textContent = text;
      }
    },
  });
  await import('../src/web/main.js');
});

it('yön önerilirken parça ve düğmeler kilitli', async () => {
  open('a.stl');
  await vi.advanceTimersByTimeAsync(0);
  const worker = workers[0];
  const part = { report: { name: 'a', level: 'ok', size: { x: 1, y: 1, z: 1 }, volumeCm3: 1, triangleCount: 1, findings: [{ id: 'bed-fit', level: 'ok', values: {} }] }, triangles: new Float32Array(9) };
  worker.onmessage({ data: { id: worker.sent.at(-1).id, ok: true, parts: [part, part] } });
  expect($('orient').disabled).toBe(false);
  $('orient').onclick();
  for (const id of ['part', 'orient', 'apply-turn', 'apply-scale', 'download', 'report']) expect($(id).disabled, id).toBe(true);
});

it('toplu listede aynı adlar ayırt edilir, ses vermeyen işçi beklenmez', async () => {
  open('kapak.stl', 'kapak.3mf', 'kol.stl', 'kol.stl', 'tek.stl');
  await vi.advanceTimersByTimeAsync(0);
  expect(names().sort()).toEqual(['kapak.3mf', 'kapak.stl', 'kol.stl (1)', 'kol.stl (2)', 'tek']);
  await vi.advanceTimersByTimeAsync(6 * 181_000);
  expect($('batch-list').children.map((row: any) => row.children[0].children[1].dataset.level)).toEqual(Array(5).fill('error'));
});

it('dil düğmesi adresteki lang değerini de değiştirir', () => {
  const replaceState = vi.fn();
  vi.stubGlobal('location', { href: 'https://example.test/?lang=en', search: '?lang=en' });
  vi.stubGlobal('history', { replaceState });
  $('lang').onclick();
  vi.unstubAllGlobals();
  expect(String(replaceState.mock.calls[0]?.[2])).toBe('https://example.test/?lang=tr');
});
