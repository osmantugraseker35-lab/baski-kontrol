import type { LoadErrorCode } from './errors.js';
import type { Orientation } from './orient.js';
import type { Printer } from './printers.js';
import type { CheckId, Finding, Level } from './types.js';

export type Lang = 'tr' | 'en';

export interface Message {
  title: string;
  /** Ne ölçüldü. */
  text: string;
  /** Ne yapmalı. Sorun yoksa boş. */
  fix: string;
}

type Format = (value: number, digits?: number) => string;
type Writer = (v: Record<string, number>, level: Level, n: Format, printer?: PrinterName) => Message;
/** Yazıcının adı ve "…'e sığıyor" için yönelme hâli. */
export type PrinterName = Pick<Printer, 'name' | 'to'>;

const tr: Record<CheckId, Writer> = {
  scale: (v, level, n) => ({
    title: 'Ölçek',
    text: level === 'ok' ? `En uzun kenar ${n(v.largest)} mm.` : `En uzun kenar yalnızca ${n(v.largest, 2)} mm.`,
    fix: level === 'ok' ? '' : 'Model metre ya da inç olarak dışa aktarılmış olabilir. Metreyse 1000, inçse 25,4 ile büyüt.',
  }),
  'bed-fit': (v, level, n, printer) => ({
    title: 'Tablaya sığma',
    text:
      level === 'error'
        ? `${printer ? `${printer.to} sığmıyor, ` : ''}${n(v.bedX, 0)} x ${n(v.bedY, 0)} x ${n(v.bedZ, 0)} mm alandan ${n(v.over)} mm taşıyor.`
        : level === 'warn'
          ? `${printer ? `${printer.to} düz` : 'Düz'} sığmıyor, Z ekseninde ${n(v.angle, 0)}° döndürünce sığıyor.`
          : printer
            ? `${printer.to} sığıyor.`
            : 'Sığıyor.',
    fix:
      level === 'error'
        ? `Parçayı böl ya da en fazla %${n(Math.floor(v.scale), 0)} ölçeğe küçült.`
        : level === 'warn'
          ? 'Dilimleyicide bu açıyla yerleştir.'
          : '',
  }),
  'open-edges': (v, level, n) => ({
    title: 'Açık yüzey',
    text: level === 'ok' ? 'Ağ kapalı.' : `${n(v.count, 0)} kenar açıkta, toplam ${n(v.length)} mm.`,
    fix: level === 'ok' ? '' : 'Delikleri kapat. Blender: Edit Mode, Select > All by Trait > Non Manifold, sonra F.',
  }),
  'non-manifold': (v, level, n) => ({
    title: 'Çakışan kenar',
    text: level === 'ok' ? 'Her kenarı iki yüz paylaşıyor.' : `${n(v.count, 0)} kenarı ikiden fazla yüz paylaşıyor.`,
    fix: level === 'ok' ? '' : 'Dilimleyici çoğunu kendisi düzeltir. Katman önizlemesinde bu bölgelere bak.',
  }),
  flipped: (v, level, n) => ({
    title: 'Ters yüzey',
    text: level === 'ok' ? 'Bütün yüzeyler dışa bakıyor.' : `${n(v.count, 0)} üçgen içeri bakıyor.`,
    fix: level === 'ok' ? '' : 'Normalleri yeniden hesapla. Blender: Edit Mode, A, Shift+N.',
  }),
  'thin-wall': (v, level, n) => ({
    title: 'İnce duvar',
    text:
      level === 'ok'
        ? 'Duvarlar en az iki hat, yatay yüzeyler en az iki katman kalınlığında.'
        : `${n(v.area, 0)} mm² bölge ince, kalınlığı ${n(v.thickness, 2)} mm'ye kadar düşüyor.`,
    fix:
      level === 'error'
        ? `${n(v.brokenArea, 0)} mm² tek hattan da ince, dilimleyici atlayabilir. Kalınlaştır.`
        : level === 'warn'
          ? 'Tek hat ya da tek katman basılır, kırılgan olur.'
          : '',
  }),
  detached: (v, level, n) => ({
    title: 'Kopuk parça',
    text:
      level === 'ok'
        ? 'Bütün gövde tablaya bağlı.'
        : `${n(v.count, 0)} parça gövdeye değmiyor, toplam ${volume(v.volume, n)}.`,
    fix: level === 'ok' ? '' : 'Gövdenin içine en az 0,5 mm göm ya da ayrı dosya olarak bas.',
  }),
  islands: (v, level, n) => ({
    title: 'Havada başlayan bölge',
    text:
      level === 'ok'
        ? 'Her katmanın altı dolu.'
        : `${n(v.count, 0)} bölge boşlukta başlıyor, en alçağı ${n(v.lowest)} mm yükseklikte.`,
    fix: level === 'ok' ? '' : 'Desteksiz basılırsa ilk katmanı düşer. Destek aç ya da yönünü değiştir.',
  }),
  overhang: (v, level, n) => ({
    title: 'Çıkıntı',
    text:
      level === 'ok'
        ? v.bridge || v.reach
          ? `${[
              v.bridge && `En uzun köprü ${n(v.bridge)} mm.`,
              v.reach && `Ucu boşta en uzun çıkıntı ${n(v.reach)} mm.`,
            ]
              .filter(Boolean)
              .join(' ')} Desteksiz basılır.`
          : 'Destek isteyen çıkıntı yok.'
        : [
            v.bridge && `İki ucu tutunan ${n(v.bridge)} mm köprü var.`,
            v.reach && `Ucu boşta ${n(v.reach)} mm çıkıntı var.`,
            v.floating && `${n(v.floating, 0)} yüzey altında hiç dayanak olmadan başlıyor.`,
          ]
            .filter(Boolean)
            .join(' '),
    fix: level === 'ok' ? '' : `Altındaki boşluk ${volume(v.supportCm3 * 1000, n)}. Destek aç ya da yönünü değiştir.`,
  }),
  'bed-contact': (v, level, n) => ({
    title: 'Tabla teması',
    text: `İlk katman ${n(v.area, 0)} mm², parça ${n(v.height)} mm yüksek.`,
    fix: level === 'ok' ? '' : 'Kenarlık (brim) ekle, baskı sırasında tabladan kopabilir.',
  }),
};

const en: Record<CheckId, Writer> = {
  scale: (v, level, n) => ({
    title: 'Scale',
    text: level === 'ok' ? `Longest side is ${n(v.largest)} mm.` : `Longest side is only ${n(v.largest, 2)} mm.`,
    fix: level === 'ok' ? '' : 'The model was probably exported in metres or inches. Scale by 1000 or 25.4.',
  }),
  'bed-fit': (v, level, n, printer) => ({
    title: 'Bed fit',
    text:
      level === 'error'
        ? `${printer ? `Does not fit the ${printer.name}: exceeds` : 'Exceeds'} the ${n(v.bedX, 0)} x ${n(v.bedY, 0)} x ${n(v.bedZ, 0)} mm volume by ${n(v.over)} mm.`
        : level === 'warn'
          ? `Fits ${printer ? `the ${printer.name} ` : ''}only when rotated ${n(v.angle, 0)}° around Z.`
          : printer
            ? `Fits the ${printer.name}.`
            : 'Fits.',
    fix:
      level === 'error'
        ? `Split the part or scale it to ${n(Math.floor(v.scale), 0)}% or less.`
        : level === 'warn'
          ? 'Place it at this angle in the slicer.'
          : '',
  }),
  'open-edges': (v, level, n) => ({
    title: 'Open surface',
    text: level === 'ok' ? 'The mesh is closed.' : `${n(v.count, 0)} open edges, ${n(v.length)} mm in total.`,
    fix: level === 'ok' ? '' : 'Close the holes. Blender: Edit Mode, Select > All by Trait > Non Manifold, then F.',
  }),
  'non-manifold': (v, level, n) => ({
    title: 'Shared edges',
    text: level === 'ok' ? 'Every edge joins two faces.' : `${n(v.count, 0)} edges join more than two faces.`,
    fix: level === 'ok' ? '' : 'Slicers repair most of these. Check the area in the layer preview.',
  }),
  flipped: (v, level, n) => ({
    title: 'Flipped faces',
    text: level === 'ok' ? 'All faces point outwards.' : `${n(v.count, 0)} triangles point inwards.`,
    fix: level === 'ok' ? '' : 'Recalculate normals. Blender: Edit Mode, A, Shift+N.',
  }),
  'thin-wall': (v, level, n) => ({
    title: 'Thin walls',
    text:
      level === 'ok'
        ? 'Walls are at least two lines wide, flat areas at least two layers thick.'
        : `${n(v.area, 0)} mm² is thin, down to ${n(v.thickness, 2)} mm.`,
    fix:
      level === 'error'
        ? `${n(v.brokenArea, 0)} mm² is thinner than a single line and may be skipped. Thicken it.`
        : level === 'warn'
          ? 'Prints as a single line or layer, so it will be fragile.'
          : '',
  }),
  detached: (v, level, n) => ({
    title: 'Loose parts',
    text:
      level === 'ok'
        ? 'The whole body reaches the bed.'
        : `${n(v.count, 0)} parts do not touch the body, ${volume(v.volume, n)} in total.`,
    fix: level === 'ok' ? '' : 'Sink them at least 0.5 mm into the body or print them separately.',
  }),
  islands: (v, level, n) => ({
    title: 'Islands',
    text:
      level === 'ok'
        ? 'Every layer rests on the one below.'
        : `${n(v.count, 0)} areas start in mid-air, the lowest at ${n(v.lowest)} mm.`,
    fix: level === 'ok' ? '' : 'Their first layer falls without support. Enable supports or reorient.',
  }),
  overhang: (v, level, n) => ({
    title: 'Overhang',
    text:
      level === 'ok'
        ? v.bridge || v.reach
          ? `${[
              v.bridge && `Longest bridge is ${n(v.bridge)} mm.`,
              v.reach && `Longest free overhang is ${n(v.reach)} mm.`,
            ]
              .filter(Boolean)
              .join(' ')} Prints without support.`
          : 'No overhang needs support.'
        : [
            v.bridge && `There is a ${n(v.bridge)} mm bridge between two supports.`,
            v.reach && `There is a ${n(v.reach)} mm overhang with a free end.`,
            v.floating && `${n(v.floating, 0)} surfaces start with nothing under them.`,
          ]
            .filter(Boolean)
            .join(' '),
    fix: level === 'ok' ? '' : `The space below is ${volume(v.supportCm3 * 1000, n)}. Enable supports or reorient.`,
  }),
  'bed-contact': (v, level, n) => ({
    title: 'Bed contact',
    text: `First layer is ${n(v.area, 0)} mm², the part is ${n(v.height)} mm tall.`,
    fix: level === 'ok' ? '' : 'Add a brim, it may come loose during the print.',
  }),
};

export function describe(finding: Finding, lang: Lang, printer?: PrinterName): Message {
  const writer = (lang === 'tr' ? tr : en)[finding.id];
  return writer(finding.values, finding.level, (value, digits = 1) => formatNumber(value, lang, digits), printer);
}

function volume(mm3: number, n: Format): string {
  return mm3 < 100 ? `${n(mm3, mm3 < 10 ? 1 : 0)} mm³` : `${n(mm3 / 1000)} cm³`;
}

export function formatNumber(value: number, lang: Lang, digits = 1): string {
  return value.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: digits });
}

export function describeOrientation(
  { current, best }: { current: Orientation; best: Orientation | null },
  lang: Lang,
): string {
  const n: Format = (value, digits = 1) => formatNumber(value, lang, digits);
  if (!best) return lang === 'tr' ? 'Şimdiki duruşu uygun, daha az destek isteyen bir yön yok.' : 'The current orientation is fine, no other needs less support.';
  const from = volume(current.supportCm3 * 1000, n);
  const to = volume(best.supportCm3 * 1000, n);
  return lang === 'tr'
    ? `X ekseninde ${n(best.x)}°, Y ekseninde ${n(best.y)}° döndür. Destek ${from} yerine ${to} olur, tabla teması ${n(best.contactMm2, 0)} mm².`
    : `Rotate ${n(best.x)}° around X and ${n(best.y)}° around Y. Support drops from ${from} to ${to}, bed contact is ${n(best.contactMm2, 0)} mm².`;
}

export const VERDICT: Record<Lang, Record<Level, string>> = {
  tr: { ok: 'Baskıya hazır', warn: 'Basılır, uyarılara bak', error: 'Basmadan önce düzelt' },
  en: { ok: 'Ready to print', warn: 'Printable, check the warnings', error: 'Fix before printing' },
};

export const LOAD_ERROR: Record<Lang, Record<LoadErrorCode, string>> = {
  tr: {
    unsupported: 'Bu dosya türü açılmıyor. STL ya da 3MF seç.',
    'stl-broken': 'STL okunamadı, dosya eksik ya da bozuk. Modeli yeniden dışa aktar.',
    '3mf-zip': '3MF okunamadı, dosya geçerli bir 3MF arşivi değil.',
    '3mf-broken': '3MF okunamadı, içindeki model bozuk. Dilimleyicide açıp yeniden kaydet.',
    '3mf-unit': '3MF okunamadı, dosyadaki ölçü birimi tanınmıyor.',
    '3mf-empty': '3MF içinde basılacak parça yok.',
  },
  en: {
    unsupported: 'This file type cannot be opened. Choose an STL or 3MF.',
    'stl-broken': 'Could not read the STL, the file is incomplete or damaged. Export the model again.',
    '3mf-zip': 'Could not read the 3MF, it is not a valid 3MF archive.',
    '3mf-broken': 'Could not read the 3MF, the model inside is damaged. Open it in a slicer and save again.',
    '3mf-unit': 'Could not read the 3MF, its unit of measure is unknown.',
    '3mf-empty': 'The 3MF has no printable parts.',
  },
};
