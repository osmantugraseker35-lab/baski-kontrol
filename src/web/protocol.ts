import type { LoadErrorCode } from '../core/errors.js';
import type { suggestOrientation } from '../core/orient.js';
import type { Finding, Report, Settings } from '../core/types.js';

export type Request =
  | { id: number; kind: 'open'; name: string; data: Uint8Array; settings: Settings }
  | { id: number; kind: 'recheck'; settings: Settings }
  | { id: number; kind: 'summary'; name: string; data: Uint8Array; settings: Settings }
  | { id: number; kind: 'close' }
  | { id: number; kind: 'orient'; part: number; settings: Settings }
  | { id: number; kind: 'rotate'; part: number; x: number; y: number; settings: Settings }
  | { id: number; kind: 'scale'; part: number; factor: number; settings: Settings };

export interface CheckedPart {
  report: Report;
  triangles: Float32Array;
}

/** Toplu listede tutulan sonuç. Model belleği tutmasın diye üçgenler atılır. */
export interface PartSummary {
  name: string;
  findings: Finding[];
  height: number;
  /** Tabladaki izin dış hattı. Yazıcı değişince sığma bununla yeniden hesaplanır. */
  footprint: Float32Array;
}

export type Suggestion = ReturnType<typeof suggestOrientation>;

export type Response =
  | { id: number; ok: true; parts: CheckedPart[] }
  | { id: number; ok: true; suggestion: Suggestion }
  | { id: number; ok: true; summary: PartSummary[] }
  | { id: number; ok: false; code: LoadErrorCode | 'crash' };
