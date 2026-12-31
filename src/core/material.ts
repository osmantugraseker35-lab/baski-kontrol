/** Yoğunluk, g/cm³. */
export const MATERIALS = { PLA: 1.24, PETG: 1.27, 'ABS / ASA': 1.05, TPU: 1.21 } as const;
export type Material = keyof typeof MATERIALS;

export interface Spool {
  material: Material;
  /** Yüzde. */
  infill: number;
  /** Kilo fiyatı. */
  price: number;
}

export interface Usage {
  grams: number;
  /** 1,75 mm filament. */
  metres: number;
  cost: number;
}

const WALLS = 2;
/** Hat, nozülden biraz geniş basılır. */
const LINE = 1.125;
const FILAMENT_MM2 = Math.PI * 0.875 ** 2;

export function surfaceArea(triangles: Float32Array): number {
  let twice = 0;
  for (let i = 0; i < triangles.length; i += 9) {
    const [ax, ay, az] = [triangles[i + 3] - triangles[i], triangles[i + 4] - triangles[i + 1], triangles[i + 5] - triangles[i + 2]];
    const [bx, by, bz] = [triangles[i + 6] - triangles[i], triangles[i + 7] - triangles[i + 1], triangles[i + 8] - triangles[i + 2]];
    twice += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
  }
  return twice / 2;
}

/** Yaklaşık malzeme: kabuk dolu, içi doluluk oranı kadar. Destek ve kenarlık dahil değil. */
export function usage(volumeCm3: number, areaMm2: number, nozzle: number, { material, infill, price }: Spool): Usage {
  const shell = Math.min(volumeCm3, (areaMm2 * WALLS * LINE * nozzle) / 1000);
  const used = shell + ((volumeCm3 - shell) * infill) / 100;
  const grams = used * MATERIALS[material];
  return { grams, metres: used / FILAMENT_MM2, cost: (grams * price) / 1000 };
}
