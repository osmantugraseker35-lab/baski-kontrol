import { gunzipSync } from 'fflate';
import { worst } from '../core/analyze.js';
import { checkBedFit } from '../core/checks/fit.js';
import { describe, describeOrientation, formatNumber, LOAD_ERROR, VERDICT, type Lang, type PrinterName } from '../core/messages.js';
import { MATERIALS, type Material, type Spool, surfaceArea, usage } from '../core/material.js';
import { PRINTERS } from '../core/printers.js';
import { writeStl } from '../core/stl.js';
import { DEFAULT_SETTINGS, type Finding, type Level, type Settings } from '../core/types.js';
import type { CheckedPart, PartSummary, Request, Response, Suggestion } from './protocol.js';
import { STRINGS } from './strings.js';
import { Viewer } from './viewer.js';
import CheckWorker from './worker.ts?worker&inline';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const form = $<HTMLFormElement>('settings-form');
const printerSelect = $<HTMLSelectElement>('printer');
const partSelect = $<HTMLSelectElement>('part');
const fileInput = $<HTMLInputElement>('file');

const requestedLang = new URLSearchParams(globalThis.location?.search).get('lang');
let lang: Lang = requestedLang === 'tr' || (requestedLang !== 'en' && stored('lang') === 'tr') ? 'tr' : 'en';
let settings = loadSettings();
let parts: CheckedPart[] = [];
let partIndex = 0;
let selected: Finding | null = null;
let suggestion: Suggestion | null = null;
/** Döndürülen ya da boyutu değişen parçalar. */
const changed = new Set<number>();
let spool = loadSpool();
let fileName = '';
type FailCode = Extract<Response, { ok: false }>['code'];
let problem: FailCode | 'sample' | null = null;
let busy = false;

interface BatchItem {
  file: File;
  /** Sırası gelmediyse ikisi de yok. */
  parts?: PartSummary[];
  failed?: FailCode;
}
let batch: BatchItem[] = [];
/** Toplu listede bir dosyaya tanınan süre, ms. */
const PATIENCE = 180_000;
let batchWorker: Worker | null = null;
/** Listeden açılan parçanın dosya içindeki sırası. */
let wanted = 0;
/** Seçilen yazıcının kimliği, kendi ölçüsünü girdiyse 'custom', hiç seçmediyse boş. */
let printer = loadPrinter();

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
  if (data.ok && 'summary' in data) return;
  if (data.ok && 'suggestion' in data) {
    suggestion = data.suggestion;
    render();
  } else if (data.ok) {
    const reopened = parts.length === data.parts.length && parts[partIndex]?.report.name === data.parts[partIndex]?.report.name;
    parts = data.parts;
    problem = null;
    showPart(reopened ? partIndex : Math.min(wanted, parts.length - 1));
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

function open(name: string, data: Uint8Array, index = 0): void {
  fileName = name;
  parts = [];
  wanted = index;
  changed.clear();
  send({ id: ++lastRequest, kind: 'open', name, data, settings: checkSettings() }, [data.buffer]);
}

/** Yazıcı seçilmeden sığma hükmü verilmediği için yön araması da tablayla sınırlanmaz. */
function checkSettings(): Settings {
  return printer ? settings : { ...settings, bed: { x: 1e6, y: 1e6, z: 1e6 } };
}

function openFiles(files: Iterable<File> | undefined): void {
  const list = [...(files ?? [])];
  if (!list.length) return;
  closeDetail();
  stopBatch();
  batch = [];
  if (list.length === 1) {
    void openItem(list[0]);
    return;
  }
  batch = list.map((file) => ({ file }));
  render();
  void runBatch();
}

async function openItem(file: File, index = 0): Promise<void> {
  const request = lastRequest;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    // Okunurken başka bir şey açıldıysa bu artık istenmiyor.
    if (request === lastRequest) open(file.name, data, index);
  } catch (error) {
    console.error(error);
    problem = 'crash';
    render();
  }
}

function closeDetail(): void {
  lastRequest++;
  worker.postMessage({ id: lastRequest, kind: 'close' } satisfies Request);
  parts = [];
  busy = false;
  problem = null;
  selected = null;
  suggestion = null;
  viewer?.setModel(null);
  viewer?.showAll();
}

function stopBatch(): void {
  batchWorker?.terminate();
  batchWorker = null;
}

/** Dosyalar tek tek, ayrı bir işçide okunur. Sıra bitince işçi bellekle birlikte kapanır. */
async function runBatch(): Promise<void> {
  stopBatch();
  const items = batch;
  let current: Worker = (batchWorker = new CheckWorker());
  for (const item of items) {
    if (item.parts || item.failed) continue;
    let data: Uint8Array | null = null;
    try {
      data = new Uint8Array(await item.file.arrayBuffer());
    } catch (error) {
      console.error(error);
    }
    if (batchWorker !== current) return;
    const response = data ? await summarise(current, item.file.name, data) : null;
    if (batchWorker !== current) return;
    if (response?.ok && 'summary' in response) item.parts = response.summary;
    else item.failed = response && !response.ok ? response.code : 'crash';
    // Bellek yetmeyip çöken işçi sıradaki dosyaları da düşürmesin.
    if (item.failed === 'crash') {
      current.terminate();
      current = batchWorker = new CheckWorker();
    }
    render();
  }
  stopBatch();
}

function summarise(target: Worker, name: string, data: Uint8Array): Promise<Response | null> {
  return new Promise((resolve) => {
    // Bellek yetmeyince tarayıcı işçiyi haber vermeden kapatabiliyor.
    const timer = setTimeout(() => resolve(null), PATIENCE + data.length / 1e4);
    const finish = (response: Response | null) => {
      clearTimeout(timer);
      resolve(response);
    };
    target.onmessage = ({ data: response }: MessageEvent<Response>) => finish(response);
    target.onerror = () => finish(null);
    target.postMessage({ id: 0, kind: 'summary', name, data, settings } satisfies Request, [data.buffer]);
  });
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

/** 3MF'te adı olmayan parçaya çekirdek "Parça 2" der, ekranda seçili dile çevrilir. */
function partName(name: string): string {
  return name.replace(/^Parça (?=\d+$)/, `${STRINGS[lang].part} `);
}

function render(): void {
  const t = STRINGS[lang];
  document.documentElement.lang = lang;
  const texts: Record<string, string> = {
    name: t.name,
    tagline: t.tagline,
    'drop-text': t.drop,
    choose: parts.length ? t.chooseOther : t.choose,
    sample: t.sample,
    source: t.source,
    lang: t.switchLang,
    tema: dark() ? t.lightTheme : t.darkTheme,
    'part-label': t.part,
    'printer-label': t.printer,
    'bed-label': t.bed,
    back: t.back,
    'batch-note': t.batchNote,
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
  document.title = t.pageTitle;
  const described = document.querySelector<HTMLMetaElement>('meta[name=description]');
  if (described) described.content = t.pageDescription;
  $('lang').lang = lang === 'tr' ? 'en' : 'tr';
  printerSelect.options[0].textContent = t.choosePrinter;
  printerSelect.options[printerSelect.options.length - 1].textContent = t.custom;

  // İş sürerken parça değişirse ya da aynı düğmeye yeniden basılırsa sonuç yanlış parçaya gider.
  partSelect.disabled = busy;
  for (const id of ['orient', 'apply-turn', 'apply-scale', 'download', 'report']) $<HTMLButtonElement>(id).disabled = busy;

  const part = parts[partIndex];
  const open = parts.length > 0 || batch.length > 0;
  $('start').hidden = open;
  $('sample').hidden = open;
  $('batch').hidden = batch.length === 0 || parts.length > 0 || busy || problem !== null;
  if (!$('batch').hidden) renderBatch();
  $('back').hidden = batch.length === 0 || !$('batch').hidden;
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
      return new Option(`${partName(r.name)}${level}`, String(i), false, i === partIndex);
    }),
  );
  const fit = report.findings.find((f) => f.id === 'bed-fit')!;
  const findings = printer ? report.findings : report.findings.filter((f) => f !== fit);
  const level = worst(findings.map((f) => f.level));
  $('verdict').textContent = !printer && level === 'ok' ? t.noProblem : VERDICT[lang][level];
  $('verdict').dataset.level = level;
  $('fit').textContent = fitText(fit);
  const { x, y, z } = report.size;
  $('facts').textContent =
    `${partName(report.name)}: ${n(x)} x ${n(y)} x ${n(z)} mm, ${n(report.volumeCm3)} cm³, ${n(report.triangleCount, 0)} ${t.triangles}`;

  const order = { error: 0, warn: 1, ok: 2 };
  const problems = findings.filter((f) => f.level !== 'ok').sort((a, b) => order[a.level] - order[b.level]);
  const passed = findings.filter((f) => f.level === 'ok');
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
      const { title, text } = describe(finding, lang, printerName());
      return element('li', '', `${title}: ${text}`);
    }),
  );
}

function printerName(): PrinterName | undefined {
  return PRINTERS.find((p) => p.id === printer);
}

function fitText(fit: Finding): string {
  if (!printer) return STRINGS[lang].needPrinter;
  const name = printerName();
  return name ? describe(fit, lang, name).text : STRINGS[lang].customFit[fit.level];
}

/** Listedeki bir parçanın sorunları ve genel sonucu, seçili yazıcıya göre. */
function judge(part: PartSummary): { level: Level; problems: Finding[] } {
  const findings = part.findings.flatMap((f) => {
    if (f.id !== 'bed-fit') return [f];
    return printer ? [checkBedFit(part.footprint, part.height, settings)] : [];
  });
  return { level: worst(findings.map((f) => f.level)), problems: findings.filter((f) => f.level !== 'ok') };
}

interface Row {
  key: string;
  name: string;
  state: Level | 'unreadable' | 'waiting';
  label: string;
  text: string;
  pick: (() => void) | null;
}

/** Uzantısız ad; aynı addan birden çoksa uzantısıyla, o da aynıysa sıra numarasıyla. */
function batchNames(): string[] {
  const short = (name: string) => name.replace(/\.(stl|3mf)$/i, '');
  const full = batch.map(({ file }) => file.name);
  return full.map((name, at) => {
    if (full.filter((other) => short(other).toLowerCase() === short(name).toLowerCase()).length < 2) return short(name);
    const same = full.filter((other) => other === name).length;
    return same < 2 ? name : `${name} (${full.slice(0, at + 1).filter((other) => other === name).length})`;
  });
}

function renderBatch(): void {
  const t = STRINGS[lang];
  const rank = { unreadable: 0, error: 1, warn: 2, ok: 3, waiting: 4 };
  const names = batchNames();
  const rows = batch.flatMap((item, file): Row[] => {
    const name = names[file];
    if (item.failed) {
      const text = item.failed === 'crash' ? t.crash : LOAD_ERROR[lang][item.failed];
      return [{ key: `${file}`, name, state: 'unreadable', label: t.unreadable, text, pick: null }];
    }
    if (!item.parts) return [{ key: `${file}`, name, state: 'waiting', label: t.waiting, text: '', pick: null }];
    return item.parts.map((part, index) => {
      const { level, problems } = judge(part);
      const fit = problems.find((f) => f.id === 'bed-fit');
      const titles = problems.filter((f) => f !== fit).map((f) => describe(f, lang).title);
      const text = [fit && fitText(fit), titles.join(', ')].filter(Boolean).join(' ');
      return {
        key: `${file}-${index}`,
        name: item.parts!.length > 1 ? `${name}: ${partName(part.name)}` : name,
        state: level,
        label: level === 'ok' ? t.ready : t[level],
        text,
        pick: () => {
          closeDetail();
          void openItem(item.file, index);
          scrollTo(0, 0);
        },
      };
    });
  });
  rows.sort((a, b) => rank[a.state] - rank[b.state]);

  const done = batch.filter((item) => item.parts || item.failed).length;
  const bad = rows.filter((row) => row.state !== 'ok').length;
  const title = done < batch.length ? t.batchRunning(done, batch.length) : t.batchDone(bad, rows.length);
  if ($('batch-title').textContent !== title) $('batch-title').textContent = title;
  $('batch-note').textContent = printer ? t.batchNote : `${t.needPrinter} ${t.batchNote}`;

  const focused = document.activeElement?.closest<HTMLElement>('[data-row]')?.dataset.row;
  $('batch-list').replaceChildren(
    ...rows.map((row) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.row = row.key;
      button.disabled = !row.pick;
      button.onclick = row.pick;
      const level = element('span', 'level', row.label);
      level.dataset.level = row.state === 'unreadable' ? 'error' : row.state;
      button.append(element('strong', '', row.name), level, element('span', 'text', row.text));
      const li = document.createElement('li');
      li.append(button);
      return li;
    }),
  );
  if (focused) document.querySelector<HTMLElement>(`[data-row="${focused}"]`)?.focus();
}

function findingRow(finding: Finding): HTMLElement {
  const { title, text, fix } = describe(finding, lang, printerName());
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

function loadPrinter(): string {
  const saved = stored('printer');
  if (saved === 'custom' || PRINTERS.some((p) => p.id === saved)) return saved!;
  // Eski kayıtta yalnızca ölçüler var. Varsayılandan farklıysa kullanıcı girmiştir.
  const { x, y, z } = settings.bed;
  const bed = DEFAULT_SETTINGS.bed;
  if (x === bed.x && y === bed.y && z === bed.z) return '';
  return PRINTERS.find((p) => p.bed.x === x && p.bed.y === y && p.bed.z === z)?.id ?? 'custom';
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

function applySettings(bedEdited: boolean): void {
  if (!form.checkValidity()) return;
  const before = settings;
  settings = {
    bed: { x: field('x').valueAsNumber, y: field('y').valueAsNumber, z: field('z').valueAsNumber },
    nozzle: field('nozzle').valueAsNumber,
    layerHeight: field('layer').valueAsNumber,
    overhangAngle: field('angle').valueAsNumber,
  };
  store('settings', JSON.stringify(settings));
  if (bedEdited) printer = matchingPrinter();
  syncPrinter();
  // Dosya daha okunurken yazıcı seçildiyse eski ayarla gelen sonuç yerine bu geçerli olur.
  if (parts.length || busy) send({ id: ++lastRequest, kind: 'recheck', settings: checkSettings() });
  const measures = (['nozzle', 'layerHeight', 'overhangAngle'] as const).some((key) => before[key] !== settings[key]);
  if (measures && batch.length) {
    for (const item of batch) delete item.parts;
    void runBatch();
  }
  render();
}

function matchingPrinter(): string {
  const { x, y, z } = settings.bed;
  const matches = (p: (typeof PRINTERS)[number]) => p.bed.x === x && p.bed.y === y && p.bed.z === z;
  return (PRINTERS.find((p) => p.id === printer && matches(p)) ?? PRINTERS.find(matches))?.id ?? 'custom';
}

function syncPrinter(): void {
  const { x, y, z } = settings.bed;
  printerSelect.value = printer;
  if (printer) store('printer', printer);
  viewer?.setBed(settings.bed, printer ? (printerName()?.name ?? `${x} x ${y} x ${z}`) : '');
}

printerSelect.append(new Option('', ''), ...PRINTERS.map((p) => new Option(p.name, p.id)), new Option('', 'custom'));
printerSelect.options[0].disabled = true;
printerSelect.onchange = () => {
  printer = printerSelect.value;
  const chosen = PRINTERS.find((p) => p.id === printer);
  if (chosen) {
    settings = { ...settings, bed: chosen.bed };
    writeForm();
  } else {
    $<HTMLDetailsElement>('settings').open = true;
    field('x').focus();
  }
  applySettings(false);
};
form.onchange = (event) => applySettings(['x', 'y', 'z'].includes((event.target as HTMLInputElement).name));
form.onsubmit = (event) => event.preventDefault();

partSelect.onchange = () => showPart(Number(partSelect.value));
fileInput.onchange = () => {
  openFiles(fileInput.files ?? undefined);
  fileInput.value = '';
};
$('sample').onclick = () => void openSample();
$('back').onclick = () => {
  closeDetail();
  render();
};
$('show-all').onclick = () => select(null);
$('orient').onclick = () => send({ id: ++lastRequest, kind: 'orient', part: partIndex, settings: checkSettings() });
$('apply-turn').onclick = () => {
  if (!suggestion?.best) return;
  const { x, y } = suggestion.best;
  changed.add(partIndex);
  send({ id: ++lastRequest, kind: 'rotate', part: partIndex, x, y, settings: checkSettings() });
};
$('download').onclick = () => {
  const { report, triangles } = parts[partIndex];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([writeStl(triangles)], { type: 'model/stl' }));
  link.download = `${partName(report.name)}-${lang === 'tr' ? 'duzenlenmis' : 'edited'}.stl`;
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
  if (busy || !input.checkValidity() || factor === 1) return;
  input.value = '100';
  changed.add(partIndex);
  suggestion = null;
  send({ id: ++lastRequest, kind: 'scale', part: partIndex, factor, settings: checkSettings() });
};

const shown = (findings: Finding[]) => (printer ? findings : findings.filter((f) => f.id !== 'bed-fit'));

$('report').onclick = () => {
  const lines = parts.flatMap((part) => {
    const { report } = part;
    const { x, y, z } = report.size;
    const n = (value: number) => formatNumber(value, lang, 1);
    return [
      partName(report.name),
      VERDICT[lang][worst(shown(report.findings).map((f) => f.level))],
      `${n(x)} x ${n(y)} x ${n(z)} mm, ${n(report.volumeCm3)} cm³`,
      usageText(part),
      ...shown(report.findings).map((finding) => {
        const { title, text, fix } = describe(finding, lang, printerName());
        const level = finding.level === 'ok' ? '' : ` (${STRINGS[lang][finding.level]})`;
        return `- ${title}${level}: ${text} ${fix}`.trimEnd();
      }),
      '',
    ];
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/plain' }));
  link.download = `${fileName.replace(/\.[^.]+$/, '')}-${lang === 'tr' ? 'rapor' : 'report'}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function dark(): boolean {
  const chosen = document.documentElement.dataset.tema;
  return chosen ? chosen === 'koyu' : systemDark.matches;
}
systemDark.addEventListener('change', render);
$('tema').onclick = () => {
  const next = dark() ? 'acik' : 'koyu';
  document.documentElement.dataset.tema = next;
  store('tema', next);
  render();
  dispatchEvent(new Event('tema'));
};
$('lang').onclick = () => {
  lang = lang === 'tr' ? 'en' : 'tr';
  store('lang', lang);
  const url = new URL(location.href);
  // Adresteki `lang` saklanan seçimden önce gelir, yenilemede eskisine dönmesin.
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', lang);
    history.replaceState(null, '', url);
  }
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
  openFiles(event.dataTransfer?.files);
});

writeForm();
syncPrinter();
render();
