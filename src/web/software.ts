import * as THREE from 'three';

/** Tablanın üstüne çizilenler. Ölçüler milimetre, köken ön sol köşe. */
export interface Pen {
  line(x0: number, y0: number, x1: number, y1: number, color: string, width: number): void;
  text(text: string, x: number, y: number, align: CanvasTextAlign): void;
}

export interface View {
  camera: THREE.PerspectiveCamera;
  lights: THREE.Light[];
  model: THREE.Mesh | null;
  lines: THREE.LineSegments | null;
  bed: { x: number; y: number };
  plateColor: string;
  outlineColor: string;
  drawPlate(pen: Pen): void;
}

/** Dururken kenarlar yumuşasın diye büyük çizilip küçültülür, bellek şişmesin diye sınırlı. */
const MAX_PIXELS = 5_000_000;

const SRGB = Uint8Array.from({ length: 4097 }, (_, i) => {
  const c = i / 4096;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});

/** WebGL'i kapalı tarayıcılar için: aynı sahneyi işlemciyle, derinlik tamponuyla çizer. */
export class SoftwareRenderer {
  private readonly context: CanvasRenderingContext2D;
  private readonly moving = new Raster();
  private readonly still = new Raster();
  private width = 0;
  private height = 0;
  private refine = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas açılamadı');
    this.context = context;
  }

  setSize(width: number, height: number): void {
    const ratio = Math.min(devicePixelRatio, 2);
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
  }

  render(view: View): void {
    clearTimeout(this.refine);
    this.paint(view, this.moving, 1);
    const sharp = Math.min((2 * this.canvas.width) / this.width, Math.sqrt(MAX_PIXELS / (this.width * this.height)));
    if (view.model && sharp > 1) this.refine = window.setTimeout(() => this.paint(view, this.still, sharp), 120);
  }

  private paint(view: View, raster: Raster, scale: number): void {
    const { context: g, canvas } = this;
    const { camera } = view;
    camera.updateMatrixWorld();
    const project = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const above = camera.position.z > 0;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (above) this.drawPlate(view, project);
    if (view.model) {
      raster.resize(Math.round(this.width * scale), Math.round(this.height * scale));
      raster.draw(view.model, view.lights, camera, project);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.imageSmoothingQuality = 'high';
      g.drawImage(raster.canvas, 0, 0, canvas.width, canvas.height);
    }
    if (!above) this.drawOutline(view, project);
    if (view.lines) {
      const p = view.lines.geometry.getAttribute('position').array;
      g.strokeStyle = (view.lines.material as THREE.LineBasicMaterial).color.getStyle();
      g.lineWidth = canvas.width / this.width;
      g.beginPath();
      for (let i = 0; i < p.length; i += 6) {
        this.trace(project, camera.near, [p[i], p[i + 1], p[i + 2]], [p[i + 3], p[i + 4], p[i + 5]]);
      }
      g.stroke();
    }
  }

  private drawPlate(view: View, project: THREE.Matrix4): void {
    const { context: g } = this;
    const { near } = view.camera;
    const { x, y } = view.bed;
    const at = (px: number, py: number): Point => [px - x / 2, py - y / 2, 0];
    g.beginPath();
    this.trace(project, near, at(0, 0), at(x, 0), at(x, y), at(0, y));
    g.fillStyle = view.plateColor;
    g.fill();
    view.drawPlate({
      line: (x0, y0, x1, y1, color, width) => {
        const middle = this.local(project, near, at((x0 + x1) / 2, (y0 + y1) / 2));
        if (!middle) return;
        const [a, b, c, d] = middle;
        g.beginPath();
        this.trace(project, near, at(x0, y0), at(x1, y1));
        g.strokeStyle = color;
        g.lineWidth = width * Math.sqrt(Math.abs(a * d - b * c));
        g.stroke();
      },
      text: (text, px, py, align) => {
        const place = this.local(project, near, at(px, py));
        if (!place) return;
        const [a, b, c, d, e, f] = place;
        // Yazı 100 birimlik boyda çizilip küçültülür, küçük punto tarayıcıda yuvarlanıyor.
        g.setTransform(a / 20, b / 20, -c / 20, -d / 20, e, f);
        g.font = '600 100px system-ui, sans-serif';
        g.textAlign = align;
        g.fillStyle = view.outlineColor;
        g.fillText(text, 0, 0);
        g.setTransform(1, 0, 0, 1, 0, 0);
      },
    });
    this.drawOutline(view, project);
  }

  private drawOutline(view: View, project: THREE.Matrix4): void {
    const { context: g } = this;
    const x = view.bed.x / 2;
    const y = view.bed.y / 2;
    g.beginPath();
    this.trace(project, view.camera.near, [-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, 0]);
    g.strokeStyle = view.outlineColor;
    g.lineWidth = this.canvas.width / this.width;
    g.stroke();
  }

  /** Noktaları ekrana taşıyıp yola ekler, kameranın arkasında kalan ucu keser. */
  private trace(project: THREE.Matrix4, near: number, ...points: Point[]): void {
    const { width, height } = this.canvas;
    const clipped = clip(points.map((p) => toClip(project.elements, p)), near, points.length > 2);
    clipped.forEach(([x, y, w], i) => {
      this.context[i ? 'lineTo' : 'moveTo']((x / w + 1) * 0.5 * width, (1 - y / w) * 0.5 * height);
    });
  }

  /** Tablanın bir noktasındaki 1 mm'nin ekrandaki karşılığı, setTransform sırasıyla. */
  private local(project: THREE.Matrix4, near: number, [x, y, z]: Point): number[] | null {
    const { width, height } = this.canvas;
    const screen = ([cx, cy, w]: Point) => [(cx / w + 1) * 0.5 * width, (1 - cy / w) * 0.5 * height];
    const origin = toClip(project.elements, [x, y, z]);
    if (origin[2] < near) return null;
    const [e, f] = screen(origin);
    const [rx, ry] = screen(toClip(project.elements, [x + 0.1, y, z]));
    const [ux, uy] = screen(toClip(project.elements, [x, y + 0.1, z]));
    return [(rx - e) * 10, (ry - f) * 10, (ux - e) * 10, (uy - f) * 10, e, f];
  }
}

type Point = [number, number, number];

/** Ekran x'i, y'si ve kameraya uzaklık. */
function toClip(m: ArrayLike<number>, [x, y, z]: Point): Point {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ];
}

function clip(points: Point[], near: number, closed: boolean): Point[] {
  if (points.every((p) => p[2] >= near)) return points;
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    if (a[2] >= near) out.push(a);
    if (i === points.length - 1 && !closed) break;
    const b = points[(i + 1) % points.length];
    if (a[2] >= near === b[2] >= near) continue;
    const t = (near - a[2]) / (b[2] - a[2]);
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near]);
  }
  return out;
}

class Raster {
  readonly canvas = document.createElement('canvas');
  private readonly context = this.canvas.getContext('2d')!;
  private image = new ImageData(1, 1);
  private pixels = new Uint32Array(1);
  /** Uzaklığın tersi: ekranda doğrusal değişir, büyük olan öndedir. */
  private depth = new Float32Array(1);

  resize(width: number, height: number): void {
    if (this.canvas.width === width && this.canvas.height === height && this.depth.length > 1) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.image = new ImageData(width, height);
    this.pixels = new Uint32Array(this.image.data.buffer);
    this.depth = new Float32Array(width * height);
  }

  draw(mesh: THREE.Mesh, lights: THREE.Light[], camera: THREE.PerspectiveCamera, project: THREE.Matrix4): void {
    this.pixels.fill(0);
    this.depth.fill(0);
    const position = mesh.geometry.getAttribute('position').array;
    const normal = mesh.geometry.getAttribute('normal').array;
    const color = mesh.geometry.getAttribute('color').array;
    const m = project.elements;
    const halfWidth = this.canvas.width / 2;
    const halfHeight = this.canvas.height / 2;
    const { near } = camera;
    const eye = camera.position;
    const light = lighting(lights);
    const w = [0, 0, 0];
    const sx = [0, 0, 0];
    const sy = [0, 0, 0];

    for (let i = 0; i < position.length; i += 9) {
      const facing =
        normal[i] * (eye.x - position[i]) +
        normal[i + 1] * (eye.y - position[i + 1]) +
        normal[i + 2] * (eye.z - position[i + 2]);
      const side = facing < 0 ? -1 : 1;
      let behind = 0;
      for (let v = 0; v < 3; v++) {
        const x = position[i + v * 3];
        const y = position[i + v * 3 + 1];
        const z = position[i + v * 3 + 2];
        w[v] = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w[v] < near) behind++;
        sx[v] = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w[v] + 1) * halfWidth;
        sy[v] = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w[v]) * halfHeight;
      }
      if (behind === 3) continue;
      const rgba = light(normal[i] * side, normal[i + 1] * side, normal[i + 2] * side, color[i], color[i + 1], color[i + 2]);
      if (!behind) {
        this.fill(sx[0], sy[0], 1 / w[0], sx[1], sy[1], 1 / w[1], sx[2], sy[2], 1 / w[2], rgba);
        continue;
      }
      const corners = [0, 3, 6].map((o) => toClip(m, [position[i + o], position[i + o + 1], position[i + o + 2]]));
      const [a, ...rest] = clip(corners, near, true).map(([x, y, d]) => [(x / d + 1) * halfWidth, (1 - y / d) * halfHeight, 1 / d]);
      for (let k = 1; k < rest.length; k++) {
        const b = rest[k - 1];
        const c = rest[k];
        this.fill(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], rgba);
      }
    }
    this.context.putImageData(this.image, 0, 0);
  }

  /** Üçgeni satır satır boyar. Ortak kenardaki piksel iki üçgenden yalnızca birine düşer. */
  private fill(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    rgba: number,
  ): void {
    const { pixels, depth } = this;
    const { width, height } = this.canvas;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (!area) return;
    const dzdx = ((z1 - z0) * (y2 - y0) - (z2 - z0) * (y1 - y0)) / area;
    const dzdy = ((z2 - z0) * (x1 - x0) - (z1 - z0) * (x2 - x0)) / area;
    const base = z0 + (0.5 - x0) * dzdx + (0.5 - y0) * dzdy;
    let t: number;
    if (y1 < y0) (t = x0), (x0 = x1), (x1 = t), (t = y0), (y0 = y1), (y1 = t);
    if (y2 < y0) (t = x0), (x0 = x2), (x2 = t), (t = y0), (y0 = y2), (y2 = t);
    if (y2 < y1) (t = x1), (x1 = x2), (x2 = t), (t = y1), (y1 = y2), (y2 = t);
    const long = (x2 - x0) / (y2 - y0);
    const last = Math.min(height, Math.ceil(y2 - 0.5));
    for (let y = Math.max(0, Math.ceil(y0 - 0.5)); y < last; y++) {
      const row = y + 0.5;
      const a = x0 + (row - y0) * long;
      const b = row < y1 ? x0 + ((row - y0) * (x1 - x0)) / (y1 - y0) : x1 + ((row - y1) * (x2 - x1)) / (y2 - y1);
      const end = Math.min(width, Math.ceil((a > b ? a : b) - 0.5));
      let x = Math.max(0, Math.ceil((a < b ? a : b) - 0.5));
      let z = base + x * dzdx + y * dzdy;
      for (let at = y * width + x; x < end; x++, at++, z += dzdx) {
        if (z > depth[at]) {
          depth[at] = z;
          pixels[at] = rgba;
        }
      }
    }
  }
}

/** Sahnedeki ışıkların mat yüzeydeki toplamı, WebGL'deki malzemeyle aynı hesap. */
function lighting(lights: THREE.Light[]) {
  const suns: { to: THREE.Vector3; color: THREE.Color }[] = [];
  const skies: { up: THREE.Vector3; sky: THREE.Color; ground: THREE.Color }[] = [];
  for (const light of lights) {
    light.updateWorldMatrix(true, false);
    const from = light.getWorldPosition(new THREE.Vector3());
    const strength = light.intensity / Math.PI;
    if (light instanceof THREE.DirectionalLight) {
      const target = light.target.getWorldPosition(new THREE.Vector3());
      suns.push({ to: from.sub(target).normalize(), color: light.color.clone().multiplyScalar(strength) });
    } else if (light instanceof THREE.HemisphereLight) {
      const sky = light.color.clone().multiplyScalar(strength);
      skies.push({ up: from.normalize(), sky, ground: light.groundColor.clone().multiplyScalar(strength) });
    }
  }
  return (x: number, y: number, z: number, r: number, g: number, b: number): number => {
    let red = 0;
    let green = 0;
    let blue = 0;
    for (const { to, color } of suns) {
      const amount = Math.max(0, to.x * x + to.y * y + to.z * z);
      red += amount * color.r;
      green += amount * color.g;
      blue += amount * color.b;
    }
    for (const { up, sky, ground } of skies) {
      const amount = 0.5 * (up.x * x + up.y * y + up.z * z) + 0.5;
      red += ground.r + (sky.r - ground.r) * amount;
      green += ground.g + (sky.g - ground.g) * amount;
      blue += ground.b + (sky.b - ground.b) * amount;
    }
    const level = (value: number) => SRGB[Math.min(4096, (value * 4096) | 0)];
    return ((255 << 24) | (level(blue * b) << 16) | (level(green * g) << 8) | level(red * r)) >>> 0;
  };
}
