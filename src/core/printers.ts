export interface Printer {
  id: string;
  name: string;
  /** Türkçe cümlede "… sığıyor" öncesine gelen hâli. */
  to: string;
  bed: { x: number; y: number; z: number };
}

export const PRINTERS: Printer[] = [
  { id: 'ender3', name: 'Creality Ender 3', to: "Creality Ender 3'e", bed: { x: 220, y: 220, z: 250 } },
  { id: 'k1', name: 'Creality K1', to: "Creality K1'e", bed: { x: 220, y: 220, z: 250 } },
  { id: 'a1mini', name: 'Bambu Lab A1 mini', to: "Bambu Lab A1 mini'ye", bed: { x: 180, y: 180, z: 180 } },
  { id: 'a1', name: 'Bambu Lab A1', to: "Bambu Lab A1'e", bed: { x: 256, y: 256, z: 256 } },
  { id: 'p1s', name: 'Bambu Lab P1S / X1C', to: "Bambu Lab P1S / X1C'ye", bed: { x: 256, y: 256, z: 256 } },
  { id: 'mk4', name: 'Prusa MK4', to: "Prusa MK4'e", bed: { x: 250, y: 210, z: 220 } },
  { id: 'mini', name: 'Prusa MINI+', to: "Prusa MINI+'a", bed: { x: 180, y: 180, z: 180 } },
];
