/** Üçgen çorbası: üçgen başına 9 sayı (3 köşe x xyz), birim mm. */
export type Triangles = Float32Array;

export interface Part {
  name: string;
  triangles: Triangles;
}

export interface Settings {
  bed: { x: number; y: number; z: number };
  nozzle: number;
  layerHeight: number;
  /** Dikeyden ölçülen açı. 0 düz duvar, 90 yatay tavan. */
  overhangAngle: number;
}

export const DEFAULT_SETTINGS: Settings = {
  bed: { x: 220, y: 220, z: 250 },
  nozzle: 0.4,
  layerHeight: 0.2,
  overhangAngle: 45,
};

export type Level = 'ok' | 'warn' | 'error';

export type CheckId =
  | 'scale'
  | 'bed-fit'
  | 'open-edges'
  | 'non-manifold'
  | 'flipped'
  | 'thin-wall'
  | 'detached'
  | 'islands'
  | 'overhang'
  | 'bed-contact';

export interface Finding {
  id: CheckId;
  level: Level;
  /** Mesajda kullanılan ölçümler. Metin messages.ts içinde kurulur. */
  values: Record<string, number>;
  /** Vurgulanacak üçgenler. */
  triangles?: Uint32Array;
  /** Vurgulanacak kenarlar: kenar başına 6 sayı. */
  segments?: Float32Array;
}

export interface Report {
  name: string;
  triangleCount: number;
  size: { x: number; y: number; z: number };
  volumeCm3: number;
  supportCm3: number;
  level: Level;
  findings: Finding[];
}
