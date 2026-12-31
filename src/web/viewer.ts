import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Finding } from '../core/types.js';
import { SoftwareRenderer, type Pen } from './software.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const darkMode = matchMedia('(prefers-color-scheme: dark)');

/** Modeli baskı tablasının üstünde gösterir. Yalnızca bir şey değişince çizer. */
export class Viewer {
  private readonly renderer: THREE.WebGLRenderer | SoftwareRenderer;
  private readonly lights: THREE.Light[];
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);
  private readonly controls: OrbitControls;
  private readonly plate = new THREE.Group();
  private model: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private lines: THREE.LineSegments | null = null;
  private findings: Finding[] = [];
  private selected: Finding | null = null;
  private bed = { x: 220, y: 220, z: 250 };
  private bedLabel = '';
  private queued = false;
  private flight = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('webgl2', { antialias: true });
    if (context) {
      this.renderer = new THREE.WebGLRenderer({ canvas, context });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    } else {
      this.renderer = new SoftwareRenderer(canvas);
    }
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => this.draw());
    this.controls.addEventListener('start', () => cancelAnimationFrame(this.flight));

    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(-0.5, -0.8, 1);
    const lamp = new THREE.DirectionalLight(0xffffff, 1.1);
    const sky = new THREE.HemisphereLight(0xffffff, 0x8a8f8c, 1.2);
    this.lights = [sun, lamp, sky];
    this.camera.add(lamp);
    this.scene.add(sky, sun, this.camera, this.plate);

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    const repaint = () => {
      this.buildPlate();
      this.paint();
    };
    darkMode.addEventListener('change', repaint);
    // Tema düğmesi.
    addEventListener('tema', repaint);
    canvas.addEventListener('keydown', (event) => this.onKey(event));
    this.resize();
  }

  setBed(bed: { x: number; y: number; z: number }, label: string): void {
    this.bed = bed;
    this.bedLabel = label;
    this.buildPlate();
    if (!this.model) this.showAll(false);
    this.draw();
  }

  setModel(triangles: Float32Array | null): void {
    if (this.model) {
      this.scene.remove(this.model);
      this.model.geometry.dispose();
      this.model.material.dispose();
      this.model = null;
    }
    this.findings = [];
    this.selected = null;
    if (triangles) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(triangles, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(triangles.length), 3));
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
      this.model = new THREE.Mesh(geometry, material);
      this.scene.add(this.model);
    }
    this.paint();
  }

  setFindings(findings: Finding[]): void {
    this.findings = findings;
    this.selected = null;
    this.paint();
  }

  /** Tek bir sorunu boyar ve kamerayı onun en çok göründüğü yöne götürür. */
  select(finding: Finding | null): void {
    this.selected = finding;
    this.paint();
    if (!finding) return this.showAll();
    const target = this.focusOf(finding);
    if (target) this.flyTo(target.center, target.radius, target.direction);
  }

  showAll(animate = true): void {
    const sphere = this.model?.geometry.boundingSphere;
    const center = sphere?.center ?? new THREE.Vector3(0, 0, this.bed.z * 0.05);
    const radius = sphere?.radius ?? Math.hypot(this.bed.x, this.bed.y) / 2;
    this.flyTo(center, radius, new THREE.Vector3(-0.55, -1, 0.7), animate);
  }

  private paint(): void {
    if (this.lines) {
      this.scene.remove(this.lines);
      this.lines.geometry.dispose();
      this.lines = null;
    }
    if (this.model) {
      const colors = this.model.geometry.getAttribute('color') as THREE.BufferAttribute;
      const base = cssColor('--model');
      const array = colors.array as Float32Array;
      for (let i = 0; i < array.length; i += 3) base.toArray(array, i);
      const shown = this.selected ? [this.selected] : [...this.findings].sort((a) => (a.level === 'error' ? 1 : -1));
      const segments: number[] = [];
      for (const finding of shown) {
        if (finding.level === 'ok') continue;
        const mark = cssColor(finding.level === 'error' ? '--mark-error' : '--mark-warn');
        for (const t of finding.triangles ?? []) for (let v = 0; v < 3; v++) mark.toArray(array, t * 9 + v * 3);
        if (finding.segments) for (const value of finding.segments) segments.push(value);
      }
      colors.needsUpdate = true;
      if (segments.length) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3));
        const material = new THREE.LineBasicMaterial({ color: cssColor('--mark-error'), depthTest: false });
        this.lines = new THREE.LineSegments(geometry, material);
        this.lines.renderOrder = 1;
        this.scene.add(this.lines);
      }
    }
    this.draw();
  }

  private focusOf(finding: Finding) {
    const p = this.model?.geometry.getAttribute('position').array;
    const whole = this.model?.geometry.boundingSphere;
    if (!p || !whole) return null;
    const box = new THREE.Box3();
    const normals: THREE.Vector3[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (const t of finding.triangles ?? []) {
      a.fromArray(p, t * 9);
      b.fromArray(p, t * 9 + 3);
      c.fromArray(p, t * 9 + 6);
      box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
      normals.push(new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)));
    }
    for (let i = 0; i < (finding.segments?.length ?? 0); i += 3) box.expandByPoint(a.fromArray(finding.segments!, i));
    if (box.isEmpty()) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    return {
      center: sphere.center,
      radius: Math.max(sphere.radius, whole.radius * 0.15),
      direction: bestDirection(normals),
    };
  }

  private flyTo(center: THREE.Vector3, radius: number, direction: THREE.Vector3, animate = true): void {
    cancelAnimationFrame(this.flight);
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect);
    const position = direction.clone().normalize().multiplyScalar((radius * 1.15) / half).add(center);
    this.camera.near = radius / 50;
    this.camera.far = radius * 100 + 2000;
    this.camera.updateProjectionMatrix();
    const fromPosition = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const started = performance.now();
    const step = (now: number) => {
      const t = animate && !reducedMotion.matches ? Math.min(1, (now - started) / 450) : 1;
      const eased = 1 - (1 - t) ** 3;
      this.controls.target.lerpVectors(fromTarget, center, eased);
      this.camera.position.lerpVectors(fromPosition, position, eased);
      this.controls.update();
      this.draw();
      if (t < 1) this.flight = requestAnimationFrame(step);
    };
    step(started);
  }

  private onKey(event: KeyboardEvent): void {
    const turns: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const zoom = event.key === '+' || event.key === '=' ? 0.85 : event.key === '-' ? 1.18 : 1;
    const turn = turns[event.key];
    if (!turn && zoom === 1) return;
    event.preventDefault();
    const offset = this.camera.position.clone().sub(this.controls.target);
    const polar = new THREE.Spherical().setFromVector3(new THREE.Vector3(offset.x, offset.z, -offset.y));
    polar.theta += (turn?.[0] ?? 0) * 0.2;
    polar.phi = THREE.MathUtils.clamp(polar.phi + (turn?.[1] ?? 0) * 0.2, 0.05, Math.PI - 0.05);
    polar.radius *= zoom;
    const next = new THREE.Vector3().setFromSpherical(polar);
    this.camera.position.set(next.x, -next.z, next.y).add(this.controls.target);
    this.controls.update();
    this.draw();
  }

  private buildPlate(): void {
    for (const child of [...this.plate.children]) {
      this.plate.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        child.material.map?.dispose();
        child.material.dispose();
      }
    }
    if (this.renderer instanceof SoftwareRenderer) return;
    const { x, y } = this.bed;
    const texture = new THREE.CanvasTexture(this.plateTexture());
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(x, y), new THREE.MeshBasicMaterial({ map: texture }));
    surface.position.z = -0.15;
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(x, y)),
      new THREE.LineBasicMaterial({ color: cssColor('--plate-mark') }),
    );
    outline.position.z = -0.1;
    this.plate.add(surface, outline);
  }

  private plateTexture(): HTMLCanvasElement {
    const { x, y } = this.bed;
    const scale = 2048 / Math.max(x, y);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(x * scale);
    canvas.height = Math.round(y * scale);
    const g = canvas.getContext('2d')!;
    g.fillStyle = css('--plate');
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = css('--plate-mark');
    g.font = `600 ${5 * scale}px system-ui, sans-serif`;
    this.drawPlate({
      line(x0, y0, x1, y1, color, width) {
        g.strokeStyle = color;
        g.lineWidth = width * scale;
        g.beginPath();
        g.moveTo(x0 * scale, (y - y0) * scale);
        g.lineTo(x1 * scale, (y - y1) * scale);
        g.stroke();
      },
      text(text, px, py, align) {
        g.textAlign = align;
        g.fillText(text, px * scale, (y - py) * scale);
      },
    });
    return canvas;
  }

  /** 10 mm kareler, kenarda cetvel, ön kenarda yazıcının adı. */
  private drawPlate(pen: Pen): void {
    const { x, y } = this.bed;
    const grid = css('--plate-line');
    const mark = css('--plate-mark');
    for (let i = 10; i < x; i += 10) pen.line(i, 0, i, y, grid, i % 50 ? 0.18 : 0.42);
    for (let i = 10; i < y; i += 10) pen.line(0, i, x, i, grid, i % 50 ? 0.18 : 0.42);
    for (let i = 10; i < x; i += 10) pen.line(i, 0, i, i % 50 ? 2 : 4, mark, 0.3);
    for (let i = 10; i < y; i += 10) pen.line(0, i, i % 50 ? 2 : 4, i, mark, 0.3);
    for (let i = 50; i < x; i += 50) pen.text(String(i), i + 1.2, 2, 'left');
    for (let i = 50; i < y; i += 50) pen.text(String(i), 5.5, i - 1.8, 'left');
    pen.text(this.bedLabel, x - 5, 12, 'right');
  }

  private resize(): void {
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  private draw(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      if (this.renderer instanceof SoftwareRenderer) {
        this.renderer.render({
          camera: this.camera,
          lights: this.lights,
          model: this.model,
          lines: this.lines,
          bed: this.bed,
          plateColor: css('--plate'),
          outlineColor: css('--plate-mark'),
          drawPlate: (pen) => this.drawPlate(pen),
        });
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    });
  }
}

/** İşaretli yüzeyin en çoğunu gösteren bakış yönü. */
function bestDirection(normals: THREE.Vector3[]): THREE.Vector3 {
  let best = new THREE.Vector3(-0.55, -1, 0.7).normalize();
  let bestScore = -1;
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      for (const z of [-0.7, 0.5, 0.9]) {
        if (x === 0 && y === 0) continue;
        const d = new THREE.Vector3(x, y, z).normalize();
        const score = normals.reduce((sum, n) => sum + Math.max(0, n.dot(d)), 0) * (y < 0 ? 1.05 : 1);
        if (score > bestScore) {
          best = d;
          bestScore = score;
        }
      }
    }
  }
  return best;
}

let probe: HTMLElement | undefined;

/** light-dark() özel değişkende çözülmeden durur, bir renk özelliğine verilip hesaplatılır. */
function css(name: string): string {
  if (!probe) document.body.append((probe = Object.assign(document.createElement('i'), { hidden: true })));
  probe.style.color = `var(${name})`;
  return getComputedStyle(probe).color;
}

function cssColor(name: string): THREE.Color {
  return new THREE.Color(css(name));
}
