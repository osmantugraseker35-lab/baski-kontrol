import type { LoadErrorCode } from '../core/errors.js';
import type { suggestOrientation } from '../core/orient.js';
import type { Report, Settings } from '../core/types.js';

export type Request =
  | { id: number; kind: 'open'; name: string; data: Uint8Array; settings: Settings }
  | { id: number; kind: 'recheck'; settings: Settings }
  | { id: number; kind: 'orient'; part: number; settings: Settings }
  | { id: number; kind: 'rotate'; part: number; x: number; y: number; settings: Settings }
  | { id: number; kind: 'scale'; part: number; factor: number; settings: Settings };

export interface CheckedPart {
  report: Report;
  triangles: Float32Array;
}

export type Suggestion = ReturnType<typeof suggestOrientation>;

export type Response =
  | { id: number; ok: true; parts: CheckedPart[] }
  | { id: number; ok: true; suggestion: Suggestion }
  | { id: number; ok: false; code: LoadErrorCode | 'crash' };
