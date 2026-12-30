export interface Printer {
  id: string;
  name: string;
  bed: { x: number; y: number; z: number };
}

export const PRINTERS: Printer[] = [
  { id: 'ender3', name: 'Creality Ender 3', bed: { x: 220, y: 220, z: 250 } },
  { id: 'k1', name: 'Creality K1', bed: { x: 220, y: 220, z: 250 } },
  { id: 'a1mini', name: 'Bambu Lab A1 mini', bed: { x: 180, y: 180, z: 180 } },
  { id: 'a1', name: 'Bambu Lab A1', bed: { x: 256, y: 256, z: 256 } },
  { id: 'p1s', name: 'Bambu Lab P1S / X1C', bed: { x: 256, y: 256, z: 256 } },
  { id: 'mk4', name: 'Prusa MK4', bed: { x: 250, y: 210, z: 220 } },
  { id: 'mini', name: 'Prusa MINI+', bed: { x: 180, y: 180, z: 180 } },
];
