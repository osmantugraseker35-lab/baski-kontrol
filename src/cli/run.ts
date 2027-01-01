import { parseArgs } from 'node:util';
import { analyze, worst } from '../core/analyze.js';
import { LoadError } from '../core/errors.js';
import { loadParts } from '../core/load.js';
import { describe, describeOrientation, formatNumber, LOAD_ERROR, VERDICT, type Lang } from '../core/messages.js';
import { suggestOrientation } from '../core/orient.js';
import { PRINTERS } from '../core/printers.js';
import { DEFAULT_SETTINGS, type Level, type Report, type Settings } from '../core/types.js';

export interface Io {
  read(path: string): Promise<{ name: string; data: Uint8Array }>;
  out(text: string): void;
  err(text: string): void;
  color: boolean;
}

type FileReport = Report & { file: string; orientation?: ReturnType<typeof suggestOrientation> };

const PRINTER_IDS = PRINTERS.map((p) => p.id).join(', ');

const TEXTS = {
  tr: {
    help: `Kullanım: baski-kontrol <dosya.stl|dosya.3mf> [...] [seçenekler]

  --yazici <ad>       ${PRINTER_IDS}
  --tabla <XxYxZ>     baskı alanı, mm (varsayılan 220x220x250)
  --nozul <mm>        nozül çapı (varsayılan 0.4)
  --katman <mm>       katman yüksekliği (varsayılan 0.2)
  --aci <derece>      desteksiz basılabilen en büyük çıkıntı açısı (varsayılan 45)
  --yon               daha az destek isteyen baskı yönünü ara
  --hepsi             sorunsuz kontrolleri de listele
  --json              sonucu JSON olarak yaz
  --lang <tr|en>      çıktı dili (varsayılan en)

Çıkış kodu: 0 basılabilir, 1 düzeltilmesi gereken hata var, 2 dosya ya da seçenek geçersiz.`,
    noFile: 'Dosya verilmedi.',
    unknownPrinter: (name: string) => `Bilinmeyen yazıcı: ${name}`,
    badBed: (flag: string) => `${flag} 220x220x250 biçiminde olmalı.`,
    range: (flag: string, min: number, max: number) => `${flag} ${min} ile ${max} arasında olmalı.`,
  },
  en: {
    help: `Usage: baski-kontrol <file.stl|file.3mf> [...] [options]

  --printer <name>    ${PRINTER_IDS}
  --bed <XxYxZ>       build volume, mm (default 220x220x250)
  --nozzle <mm>       nozzle diameter (default 0.4)
  --layer <mm>        layer height (default 0.2)
  --angle <degrees>   largest overhang angle printable without support (default 45)
  --orient            look for a print orientation that needs less support
  --all               also list the checks that passed
  --json              print the result as JSON
  --lang <tr|en>      language of the output (default en)

Exit code: 0 printable, 1 there is an error to fix, 2 a file or an option is invalid.`,
    noFile: 'No file given.',
    unknownPrinter: (name: string) => `Unknown printer: ${name}`,
    badBed: (flag: string) => `${flag} must look like 220x220x250.`,
    range: (flag: string, min: number, max: number) => `${flag} must be between ${min} and ${max}.`,
  },
};

/** Seçeneklerden önce okunur ki onların hatası da o dilde çıksın. */
function askedLang(argv: string[]): Lang {
  const { values } = parseArgs({ args: argv, strict: false, options: { lang: { type: 'string' }, dil: { type: 'string' } } });
  return (values.lang ?? values.dil) === 'tr' ? 'tr' : 'en';
}

export async function run(argv: string[], io: Io): Promise<number> {
  const lang = askedLang(argv);
  const { help } = TEXTS[lang];
  let options: ReturnType<typeof readOptions>;
  try {
    options = readOptions(argv, lang);
  } catch (error) {
    io.err(`${messageOf(error)}\n\n${help}`);
    return 2;
  }
  if (options.help) {
    io.out(help);
    return 0;
  }

  let unreadable = false;
  const reports: FileReport[] = [];
  for (const file of options.files) {
    try {
      const { name, data } = await io.read(file);
      for (const part of loadParts(name, data)) {
        const report: FileReport = { file, ...analyze(part, options.settings) };
        if (options.orient) report.orientation = suggestOrientation(part.triangles, options.settings);
        reports.push(report);
        if (!options.json) io.out(format(report, options.lang, options.all, io.color));
      }
    } catch (error) {
      unreadable = true;
      io.err(`${file}: ${error instanceof LoadError ? LOAD_ERROR[options.lang][error.code] : messageOf(error)}`);
    }
  }
  if (options.json) io.out(JSON.stringify(reports.map((r) => toJson(r, options.lang)), null, 2));
  if (unreadable) return 2;
  return worst(reports.map((r) => r.level)) === 'error' ? 1 : 0;
}

function readOptions(argv: string[], lang: Lang) {
  const t = TEXTS[lang];
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      yazici: { type: 'string' },
      tabla: { type: 'string' },
      nozul: { type: 'string' },
      katman: { type: 'string' },
      aci: { type: 'string' },
      printer: { type: 'string' },
      bed: { type: 'string' },
      nozzle: { type: 'string' },
      layer: { type: 'string' },
      angle: { type: 'string' },
      lang: { type: 'string' },
      dil: { type: 'string' },
      orient: { type: 'boolean', default: false },
      yon: { type: 'boolean', default: false },
      all: { type: 'boolean', default: false },
      hepsi: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (!values.help && positionals.length === 0) throw new Error(t.noFile);
  const wanted = values.lang ?? values.dil;
  if (wanted !== undefined && wanted !== 'tr' && wanted !== 'en') throw new Error(`${wanted}: tr, en`);

  /** Verilen değer ve hatada anılacak seçenek adı. */
  const given = (english: 'printer' | 'bed' | 'nozzle' | 'layer' | 'angle', turkish: 'yazici' | 'tabla' | 'nozul' | 'katman' | 'aci') =>
    values[english] !== undefined ? ([`--${english}`, values[english]] as const) : ([`--${turkish}`, values[turkish]] as const);
  const number = ([flag, text]: readonly [string, string | undefined], fallback: number, min: number, max: number): number => {
    if (text === undefined) return fallback;
    const value = Number(text.replace(',', '.'));
    if (!(value >= min && value <= max)) throw new Error(t.range(flag, min, max));
    return value;
  };

  const settings: Settings = {
    bed: DEFAULT_SETTINGS.bed,
    nozzle: number(given('nozzle', 'nozul'), DEFAULT_SETTINGS.nozzle, 0.1, 2),
    layerHeight: number(given('layer', 'katman'), DEFAULT_SETTINGS.layerHeight, 0.04, 1),
    overhangAngle: number(given('angle', 'aci'), DEFAULT_SETTINGS.overhangAngle, 1, 89),
  };
  const [, printerId] = given('printer', 'yazici');
  if (printerId) {
    const printer = PRINTERS.find((p) => p.id === printerId);
    if (!printer) throw new Error(t.unknownPrinter(printerId));
    settings.bed = printer.bed;
  }
  const [bedFlag, bedText] = given('bed', 'tabla');
  if (bedText) {
    const bed = bedText.split(/x/i).map(Number);
    if (bed.length !== 3 || !bed.every((v) => v > 0 && Number.isFinite(v))) {
      throw new Error(t.badBed(bedFlag));
    }
    settings.bed = { x: bed[0]!, y: bed[1]!, z: bed[2]! };
  }
  return {
    files: positionals,
    settings,
    lang,
    all: values.all || values.hepsi,
    orient: values.orient || values.yon,
    json: values.json,
    help: values.help,
  };
}

const MARK: Record<Lang, Record<Level, string>> = {
  tr: { ok: 'tamam', warn: 'uyarı', error: 'HATA ' },
  en: { ok: 'ok   ', warn: 'warn ', error: 'ERROR' },
};
const COLOR: Record<Level, number> = { ok: 32, warn: 33, error: 31 };

function format(report: FileReport, lang: Lang, all: boolean, color: boolean): string {
  const paint = (level: Level, text: string) => (color ? `\x1b[${COLOR[level]}m${text}\x1b[0m` : text);
  const n = (value: number, digits = 1) => formatNumber(value, lang, digits);
  const { x, y, z } = report.size;
  const triangles = lang === 'tr' ? 'üçgen' : 'triangles';
  const lines = [
    `${report.name}  ${n(x)} x ${n(y)} x ${n(z)} mm, ${n(report.volumeCm3)} cm³, ${n(report.triangleCount, 0)} ${triangles}`,
  ];
  for (const finding of report.findings) {
    if (finding.level === 'ok' && !all) continue;
    const { title, text, fix } = describe(finding, lang);
    lines.push(`  ${paint(finding.level, MARK[lang][finding.level])}  ${title}: ${text}`);
    if (fix) lines.push(`         ${fix}`);
  }
  if (report.orientation) {
    lines.push(`  ${lang === 'tr' ? 'yön    ' : 'orient '}${describeOrientation(report.orientation, lang)}`);
  }
  lines.push(`  ${paint(report.level, VERDICT[lang][report.level])}`, '');
  return lines.join('\n');
}

function toJson(report: FileReport, lang: Lang) {
  const { findings, ...rest } = report;
  return {
    ...rest,
    findings: findings.map((f) => ({ id: f.id, level: f.level, values: f.values, ...describe(f, lang) })),
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
