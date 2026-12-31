import { gunzipSync } from 'fflate';
import { describe, describeOrientation, formatNumber, LOAD_ERROR, VERDICT, type Lang } from '../core/messages.js';
import { MATERIALS, type Material, type Spool, surfaceArea, usage } from '../core/material.js';
import { PRINTERS } from '../core/printers.js';
import { writeStl } from '../core/stl.js';
import { DEFAULT_SETTINGS, type Finding, type Settings } from '../core/types.js';
import type { CheckedPart, Request, Response, Suggestion } from './protocol.js';
import { STRINGS } from './strings.js';
import { Viewer } from './viewer.js';
import CheckWorker from './worker.ts?worker&inline';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const form = $<HTMLFormElement>('settings-form');
const printerSelect = $<HTMLSelectElement>('printer');
const partSelect = $<HTMLSelectElement>('part');
const fileInput = $<HTMLInputElement>('file');

let lang: Lang = stored('lang') === 'en' ? 'en' : 'tr';
let settings = loadSettings();
let parts: CheckedPart[] = [];
let partIndex = 0;
let selected: Finding | null = null;
let suggestion: Suggestion | null = null;
/** Döndürülen ya da boyutu değişen parçalar. */
const changed = new Set<number>();
let spool = loadSpool();
let fileName = '';
let problem: Extract<Response, { ok: false }>['code'] | 'sample' | null = null;
let busy = false;

let viewer: Viewer | null = null;
try {
  viewer = new Viewer($<HTMLCanvasElement>('view'));
} catch (error) {
  console.error(error);
  $('view').hidden = true;
  $('no-webgl').hidden = false;
}

const worker = new CheckWorker();
let lastRequest = 0;
worker.onmessage = ({ data }: MessageEvent<Response>) => {
  if (data.id !== lastRequest) return;
  busy = false;
  if (data.ok && 'suggestion' in data) {
    suggestion = data.suggestion;
    render();
  } else if (data.ok) {
    const reopened = parts.length === data.parts.length && parts[partIndex]?.report.name === data.parts[partIndex]?.report.name;
    parts = data.parts;
    problem = null;
    showPart(reopened ? partIndex : 0);
  } else {
    parts = [];
    problem = data.code;
    viewer?.setModel(null);
    viewer?.showAll();
    render();
  }
};
worker.onerror = () => {
  busy = false;
  problem = 'crash';
  render();
};

function send(request: Request, transfer: Transferable[] = []): void {
  busy = true;
  problem = null;
  render();
  worker.postMessage(request, transfer);
}

function open(name: string, data: Uint8Array): void {
  fileName = name;
  parts = [];
  changed.clear();
  send({ id: ++lastRequest, kind: 'open', name, data, settings }, [data.buffer]);
}

async function openFile(file: File | undefined): Promise<void> {
  if (file) open(file.name, new Uint8Array(await file.arrayBuffer()));
}

async function openSample(): Promise<void> {
  try {
    // Tek dosyalık sürümde örnek sayfanın içindedir, diskten açılan sayfa başka dosya okuyamaz.
    const embedded = document.getElementById('sample-data')?.textContent;
    const response = await fetch(embedded ? `data:;base64,${embedded}` : `${import.meta.env.BASE_URL}altay-kule.stl`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    open('altay-kule.stl', embedded ? gunzipSync(bytes) : bytes);
  } catch (error) {
    console.error(error);
    problem = 'sample';
    render();
  }
}

function showPart(index: number): void {
  partIndex = index;
  selected = null;
  suggestion = null;
  viewer?.setModel(parts[index].triangles);
  viewer?.setFindings(parts[index].report.findings);
  viewer?.showAll();
  render();
}

function select(finding: Finding | null): void {
  selected = finding;
  viewer?.select(finding);
  render();
}

function render(): void {
  const t = STRINGS[lang];
  document.documentElement.lang = lang;
  const texts: Record<string, string> = {
    tagline: t.tagline,
    'drop-text': t.drop,
    choose: parts.length ? t.chooseOther : t.choose,
    sample: t.sample,
    source: t.source,
    lang: t.switchLang,
    'part-label': t.part,
    'printer-label': t.printer,
    'bed-label': t.bed,
    'bed-x-label': t.width,
    'bed-y-label': t.depth,
    'bed-z-label': t.height,
    'nozzle-label': t.nozzle,
    'layer-label': t.layer,
    'angle-label': t.angle,
    'settings-title': t.settings,
    'show-all': t.showAll,
    orient: t.orient,
    'apply-turn': t.applyTurn,
    download: t.download,
    'scale-label': t.scale,
    'apply-scale': t.applyScale,
    'usage-title': t.usageTitle,
    'material-label': t.material,
    'infill-label': t.infill,
    'price-label': t.price,
    'usage-note': t.usageNote,
    report: t.report,
    suggestion: suggestion ? describeOrientation(suggestion, lang) : '',
    'no-webgl': t.noWebgl,
    'drop-target': t.dropHere,
    status: busy ? `${t.checking}: ${fileName}` : '',
    problem: problemText(),
  };
  for (const [id, text] of Object.entries(texts)) $(id).textContent = text;
  $('view').setAttribute('aria-label', t.viewer);
  $('lang').lang = lang === 'tr' ? 'en' : 'tr';
  printerSelect.options[printerSelect.options.length - 1].textContent = t.custom;

  const part = parts[partIndex];
  $('start').hidden = parts.length > 0;
  $('sample').hidden = parts.length > 0;
  $('result').hidden = !part;
  $('result').setAttribute('aria-busy', String(busy));
  if (part) {
    renderReport(part);
    $('usage-text').textContent = usageText(part);
  }
}

function usageText({ report, triangles }: CheckedPart): string {
  const { grams, metres, cost } = usage(report.volumeCm3, surfaceArea(triangles), settings.nozzle, spool);
  const n = (value: number) => formatNumber(value, lang, value < 10 ? 1 : 0);
  return STRINGS[lang].usage(n(grams), n(metres), spool.price ? n(cost) : '');
}

function problemText(): string {
  if (!problem) return '';
  if (problem === 'crash') return STRINGS[lang].crash;
  if (problem === 'sample') return STRINGS[lang].sampleFailed;
  return LOAD_ERROR[lang][problem];
}

function renderReport({ report }: CheckedPart): void {
  const t = STRINGS[lang];
  const n = (value: number, digits = 1) => formatNumber(value, lang, digits);
  $('part-field').hidden = parts.length < 2;
  partSelect.replaceChildren(
    ...parts.map(({ report: r }, i) => {
      const level = r.level === 'ok' ? '' : ` (${t[r.level].toLocaleLowerCase(lang)})`;
      return new Option(`${r.name}${level}`, String(i), false, i === partIndex);
    }),
  );
  $('verdict').textContent = VERDICT[lang][report.level];
  $('verdict').dataset.level = report.level;
  const { x, y, z } = report.size;
  $('facts').textContent =
    `${report.name}: ${n(x)} x ${n(y)} x ${n(z)} mm, ${n(report.volumeCm3)} cm³, ${n(report.triangleCount, 0)} ${t.triangles}`;

  const order = { error: 0, warn: 1, ok: 2 };
  const problems = report.findings.filter((f) => f.level !== 'ok').sort((a, b) => order[a.level] - order[b.level]);
  const passed = report.findings.filter((f) => f.level === 'ok');
  const focused = document.activeElement?.closest<HTMLElement>('[data-check]')?.dataset.check;
  $('findings').replaceChildren(...problems.map(findingRow));
  if (focused) document.querySelector<HTMLElement>(`[data-check="${focused}"]`)?.focus();
  $('show-all').hidden = !selected;
  $('orient').hidden = suggestion !== null;
  $('apply-turn').hidden = !suggestion?.best;
  $('download').hidden = !changed.has(partIndex);
  $('clean').hidden = passed.length === 0;
  $('clean-title').textContent = t.clean(passed.length);
  $('passed').replaceChildren(
    ...passed.map((finding) => {
      const { title, text } = describe(finding, lang);
      return element('li', '', `${title}: ${text}`);
    }),
  );
}

function findingRow(finding: Finding): HTMLElement {
  const { title, text, fix } = describe(finding, lang);
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.check = finding.id;
  button.setAttribute('aria-pressed', String(finding === selected));
  const level = element('span', 'level', finding.level === 'error' ? STRINGS[lang].error : STRINGS[lang].warn);
  level.dataset.level = finding.level;
  button.append(element('strong', '', title), level, element('span', 'text', text), element('span', 'fix', fix));
  button.onclick = () => select(finding === selected ? null : finding);
  const row = document.createElement('li');
  row.append(button);
  return row;
}

function element(tag: string, className: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

// Ayarlar

function stored(key: string): string | null {
  try {
    return localStorage.getItem(`baski-kontrol:${key}`);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(`baski-kontrol:${key}`, value);
  } catch {
    // Gizli pencerede depolama kapalı olabilir, ayar bu oturumluk kalır.
  }
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(stored('settings') ?? '') as Settings;
    const values = [saved.bed.x, saved.bed.y, saved.bed.z, saved.nozzle, saved.layerHeight, saved.overhangAngle];
    if (values.every((v) => Number.isFinite(v) && v > 0)) return saved;
  } catch {
    // Kayıt yok ya da bozuk.
  }
  return structuredClone(DEFAULT_SETTINGS);
}

function loadSpool(): Spool {
  try {
    const saved = JSON.parse(stored('spool') ?? '') as Spool;
    if (saved.material in MATERIALS && saved.infill >= 0 && saved.infill <= 100 && saved.price >= 0) return saved;
  } catch {
    // Kayıt yok ya da bozuk.
  }
  return { material: 'PLA', infill: 15, price: 0 };
}

function field(name: string): HTMLInputElement {
  return form.elements.namedItem(name) as HTMLInputElement;
}

function writeForm(): void {
  field('x').value = String(settings.bed.x);
  field('y').value = String(settings.bed.y);
  field('z').value = String(settings.bed.z);
  field('nozzle').value = String(settings.nozzle);
  field('layer').value = String(settings.layerHeight);
  field('angle').value = String(settings.overhangAngle);
}

function applySettings(): void {
  if (!form.checkValidity()) return;
  settings = {
    bed: { x: field('x').valueAsNumber, y: field('y').valueAsNumber, z: field('z').valueAsNumber },
    nozzle: field('nozzle').valueAsNumber,
    layerHeight: field('layer').valueAsNumber,
    overhangAngle: field('angle').valueAsNumber,
  };
  store('settings', JSON.stringify(settings));
  syncPrinter();
  if (parts.length) send({ id: ++lastRequest, kind: 'recheck', settings });
}

function syncPrinter(): void {
  const { x, y, z } = settings.bed;
  const matches = (p: (typeof PRINTERS)[number]) => p.bed.x === x && p.bed.y === y && p.bed.z === z;
  const current = PRINTERS.find((p) => p.id === printerSelect.value && matches(p)) ?? PRINTERS.find(matches);
  printerSelect.value = current?.id ?? 'custom';
  viewer?.setBed(settings.bed, current?.name ?? `${x} x ${y} x ${z}`);
}

printerSelect.append(...PRINTERS.map((p) => new Option(p.name, p.id)), new Option('', 'custom'));
printerSelect.onchange = (event) => {
  event.stopPropagation();
  const printer = PRINTERS.find((p) => p.id === printerSelect.value);
  if (!printer) return;
  settings = { ...settings, bed: printer.bed };
  writeForm();
  applySettings();
};
form.onchange = applySettings;
form.onsubmit = (event) => event.preventDefault();

partSelect.onchange = () => showPart(Number(partSelect.value));
fileInput.onchange = () => {
  void openFile(fileInput.files?.[0]);
  fileInput.value = '';
};
$('sample').onclick = () => void openSample();
$('show-all').onclick = () => select(null);
$('orient').onclick = () => send({ id: ++lastRequest, kind: 'orient', part: partIndex, settings });
$('apply-turn').onclick = () => {
  if (!suggestion?.best) return;
  const { x, y } = suggestion.best;
  changed.add(partIndex);
  send({ id: ++lastRequest, kind: 'rotate', part: partIndex, x, y, settings });
};
$('download').onclick = () => {
  const { report, triangles } = parts[partIndex];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([writeStl(triangles)], { type: 'model/stl' }));
  link.download = `${report.name}-duzenlenmis.stl`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
const spoolForm = $<HTMLFormElement>('spool');
const spoolField = (name: string) => spoolForm.elements.namedItem(name) as HTMLInputElement;
$('material').append(...Object.keys(MATERIALS).map((name) => new Option(name)));
spoolField('material').value = spool.material;
spoolField('infill').value = String(spool.infill);
spoolField('price').value = spool.price ? String(spool.price) : '';
spoolForm.oninput = () => {
  if (!spoolForm.checkValidity()) return;
  spool = { material: spoolField('material').value as Material, infill: spoolField('infill').valueAsNumber, price: spoolField('price').valueAsNumber || 0 };
  store('spool', JSON.stringify(spool));
  if (parts.length) $('usage-text').textContent = usageText(parts[partIndex]);
};
spoolForm.onsubmit = (event) => event.preventDefault();

$('resize').onsubmit = (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>('scale');
  const factor = input.valueAsNumber / 100;
  if (!input.checkValidity() || factor === 1) return;
  input.value = '100';
  changed.add(partIndex);
  suggestion = null;
  send({ id: ++lastRequest, kind: 'scale', part: partIndex, factor, settings });
};

$('report').onclick = () => {
  const lines = parts.flatMap((part) => {
    const { report } = part;
    const { x, y, z } = report.size;
    const n = (value: number) => formatNumber(value, lang, 1);
    return [
      report.name,
      VERDICT[lang][report.level],
      `${n(x)} x ${n(y)} x ${n(z)} mm, ${n(report.volumeCm3)} cm³`,
      usageText(part),
      ...report.findings.map((finding) => {
        const { title, text, fix } = describe(finding, lang);
        const level = finding.level === 'ok' ? '' : ` (${STRINGS[lang][finding.level]})`;
        return `- ${title}${level}: ${text} ${fix}`.trimEnd();
      }),
      '',
    ];
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/plain' }));
  link.download = `${fileName.replace(/\.[^.]+$/, '')}-rapor.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
$('lang').onclick = () => {
  lang = lang === 'tr' ? 'en' : 'tr';
  store('lang', lang);
  render();
};

let dragDepth = 0;
addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  $('drop-target').hidden = false;
});
addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $('drop-target').hidden = true;
  }
});
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  $('drop-target').hidden = true;
  void openFile(event.dataTransfer?.files[0]);
});

writeForm();
syncPrinter();
render();
