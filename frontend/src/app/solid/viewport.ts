import {
  AfterViewInit,
  Component,
  ElementRef,
  OnChanges,
  OnDestroy,
  ViewChild,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { cadTheme } from '../ui/canvas-theme';
import { UiPreferences } from '../ui/preferences';
import { ModelResult, Pick, PickMode, Vector } from './model';
import { ViewCubeComponent } from './view-cube';
import {
  NavigationFrame,
  ViewOrientation,
  standardViews,
  uprightRotation,
  worldVector,
} from './view-orientations';

const perspectiveFov = 40;
const snapDuration = 260;
const cameraBack = new Vector3(0, 0, 1);

@Component({
  selector: 'solid-viewport',
  imports: [ViewCubeComponent],
  template: `
    <div
      #canvas
      class="canvas"
      aria-label="3D CAD viewport"
      (pointerdown)="begin($event)"
      (pointerup)="pick($event)"
    ></div>
    @if (unavailable()) {
      <p role="status">
        WebGL 2 is required for the 3D preview. Kernel measurements remain available.
      </p>
    } @else {
      <view-cube
        [rotation]="cameraOrientation()"
        [frame]="navigationFrame()"
        (viewSelected)="snapTo($event)"
        (frameChanged)="setNavigationFrame($event)"
        (home)="home()"
      />
    }
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      block-size: clamp(400px, 63vh, 850px);
      background: var(--cad-bg);
    }
    .canvas {
      width: 100%;
      height: 100%;
      touch-action: none;
    }
    view-cube {
      position: absolute;
      z-index: 1;
      inset-block-start: 12px;
      inset-inline-end: 12px;
    }
    p {
      position: absolute;
      inset: 1rem 1rem auto;
      color: white;
    }
  `,
})
export class SolidViewport implements AfterViewInit, OnChanges, OnDestroy {
  model = input<ModelResult | null>(null);
  mode = input<PickMode>('solid');
  selection = input<Pick | null>(null);
  selected = output<Pick | null>();
  @ViewChild('canvas') host!: ElementRef<HTMLDivElement>;
  unavailable = signal(false);
  protected readonly navigationFrame = signal<NavigationFrame>('z-up');
  protected readonly cameraOrientation = signal(
    uprightRotation(worldVector(standardViews.iso.direction, 'z-up'), 'z-up'),
  );
  private readonly preferences = inject(UiPreferences);
  private scene = new Scene();
  private objects = new Group();
  private solid = new Group();
  private edges = new Group();
  private faceMaterial = new MeshStandardMaterial({
    color: 0x65b6c1,
    roughness: 0.48,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private selectedFace = new MeshStandardMaterial({
    color: 0xab8ef7,
    roughness: 0.48,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private edgeMaterial = new LineBasicMaterial({ color: 0x283c4b });
  private selectedEdge = new LineBasicMaterial({ color: 0xffd48a, depthTest: false });
  private ray = new Raycaster();
  private camera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera(
    perspectiveFov,
    1,
    0.01,
    100000,
  );
  private controls?: OrbitControls;
  private renderer?: WebGLRenderer;
  private observer?: ResizeObserver;
  private cameraAnimation?: number;
  private previous?: ModelResult | null;
  private anchor?: Vector2;
  private radius = 10;
  private orthographicSpan = 10;
  private origin = new Vector3();
  private width = 1;
  private height = 1;

  ngAfterViewInit() {
    try {
      this.renderer = new WebGLRenderer({ antialias: true });
    } catch {
      this.unavailable.set(true);
      return;
    }
    const element = this.host.nativeElement;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    element.appendChild(this.renderer.domElement);
    this.scene.background = new Color(cadTheme().background);
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(2, -3, 5);
    this.scene.add(new HemisphereLight(0xf3fcff, 0x354454, 2), light, this.objects);
    this.objects.add(this.solid, this.edges);
    this.camera.position.set(0, -30, 20);
    this.camera.up.copy(worldVector([0, 0, 1], this.navigationFrame()));
    this.camera.lookAt(0, 0, 0);
    this.connectControls();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(element);
    this.resize();
    this.ngOnChanges();
  }

  ngOnChanges() {
    if (!this.renderer) return;
    const result = this.model();
    if (this.previous !== result) {
      this.previous = result;
      this.clearGeometry();
      this.bounds().getCenter(this.origin);
      for (const face of result?.faces ?? []) {
        const geometry = this.geometry(face.points);
        geometry.setIndex(face.triangles.flat());
        geometry.computeVertexNormals();
        const mesh = new Mesh(geometry, this.faceMaterial);
        mesh.userData['id'] = face.id;
        this.solid.add(mesh);
      }
      for (const edge of result?.edges ?? []) {
        const line = new Line(this.geometry(edge.points), this.edgeMaterial);
        line.userData['id'] = edge.id;
        this.edges.add(line);
      }
      this.home(false);
    }
    const selection = this.selection();
    for (const node of this.solid.children as Mesh[]) {
      node.material =
        selection?.kind === 'solid' ||
        (selection?.kind === 'face' && node.userData['id'] === selection.id)
          ? this.selectedFace
          : this.faceMaterial;
    }
    for (const node of this.edges.children as Line[]) {
      node.material =
        selection?.kind === 'edge' && node.userData['id'] === selection.id
          ? this.selectedEdge
          : this.edgeMaterial;
    }
    this.draw();
  }

  private geometry(points: Vector[]) {
    const local = points.flatMap(([x, y, z]) => [
      x - this.origin.x,
      y - this.origin.y,
      z - this.origin.z,
    ]);
    return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(local, 3));
  }
  private clearGeometry() {
    for (const group of [this.solid, this.edges]) {
      for (const node of group.children as (Mesh | Line)[]) node.geometry.dispose();
      group.clear();
    }
  }
  private connectControls(target = new Vector3()) {
    this.controls?.dispose();
    const position = this.camera.position.clone();
    const rotation = this.camera.quaternion.clone();
    this.controls = new OrbitControls(this.camera, this.renderer!.domElement);
    this.controls.target.copy(target);
    // OrbitControls initializes against its default target. Restore the pose we connected it to.
    this.camera.position.copy(position);
    this.camera.quaternion.copy(rotation);
    this.controls.addEventListener('start', () => this.beginOrbit());
    this.controls.addEventListener('change', () => this.draw());
  }
  private resize() {
    this.width = Math.max(1, this.host.nativeElement.clientWidth);
    this.height = Math.max(1, this.host.nativeElement.clientHeight);
    this.renderer?.setSize(this.width, this.height);
    const aspect = this.width / this.height;
    if (this.camera instanceof PerspectiveCamera) this.camera.aspect = aspect;
    else {
      this.camera.left = -this.orthographicSpan * aspect;
      this.camera.right = this.orthographicSpan * aspect;
      this.camera.top = this.orthographicSpan;
      this.camera.bottom = -this.orthographicSpan;
    }
    this.camera.updateProjectionMatrix();
    this.draw();
  }
  private draw() {
    const rotation = this.camera.quaternion;
    if (Math.abs(this.cameraOrientation().dot(rotation)) < 1 - 1e-13) {
      this.cameraOrientation.set(rotation.clone());
    }
    this.renderer?.render(this.scene, this.camera);
  }
  private bounds() {
    const model = this.model();
    const body = model?.features.find((item) => item.id === model.display_id);
    return body ? new Box3(new Vector3(...body.minimum), new Vector3(...body.maximum)) : new Box3();
  }

  projection(orthographic: boolean) {
    if (!this.controls || orthographic === this.camera instanceof OrthographicCamera) return;
    this.cancelCameraAnimation();
    const previous = this.camera;
    const target = this.controls.target.clone();
    const distance = previous.position.distanceTo(target);
    const perspectiveSpan = distance * Math.tan((perspectiveFov * Math.PI) / 360);
    const oldSpan =
      previous instanceof OrthographicCamera ? this.orthographicSpan : perspectiveSpan;
    this.camera = orthographic
      ? new OrthographicCamera(-1, 1, 1, -1, previous.near, previous.far)
      : new PerspectiveCamera(perspectiveFov, 1, previous.near, previous.far);
    this.camera.up.copy(previous.up);
    this.camera.position.copy(previous.position);
    this.camera.quaternion.copy(previous.quaternion);
    const newSpan = orthographic ? this.orthographicSpan : perspectiveSpan;
    this.camera.zoom = distance > 0 ? (previous.zoom * newSpan) / oldSpan : previous.zoom;
    this.connectControls(target);
    this.resize();
  }

  view(view: keyof typeof standardViews) {
    this.snapTo(standardViews[view]);
  }

  protected snapTo(view: ViewOrientation) {
    const controls = this.controls;
    if (!controls) return;
    this.moveCamera(view, controls.target.clone(), controls.getDistance(), this.camera.zoom);
  }

  protected home(animate = true) {
    if (!this.controls) return;
    const box = this.bounds();
    const center = box.getCenter(new Vector3()).sub(this.origin);
    this.radius = box.isEmpty() ? 10 : Math.max(0.0001, box.getSize(new Vector3()).length() / 2);
    const fit = Math.max(1, this.height / this.width);
    this.orthographicSpan = this.radius * 1.2 * fit;
    this.camera.near = this.radius / 1000;
    this.camera.far = this.radius * Math.max(100, 8 * fit);
    this.resize();
    this.moveCamera(standardViews.iso, center, this.radius * 3.3 * fit, 1, animate);
  }

  protected setNavigationFrame(frame: NavigationFrame) {
    const controls = this.controls;
    if (!controls || frame === this.navigationFrame()) return;
    this.cancelCameraAnimation();
    this.navigationFrame.set(frame);
    this.camera.up.copy(worldVector([0, 0, 1], frame));
    const target = controls.target.clone();
    this.camera.quaternion.copy(uprightRotation(this.camera.position.clone().sub(target), frame));
    this.connectControls(target);
    this.draw();
  }

  private moveCamera(
    view: ViewOrientation,
    target: Vector3,
    distance: number,
    zoom: number,
    animate = true,
  ) {
    const controls = this.controls!;
    this.cancelCameraAnimation();
    const frame = this.navigationFrame();
    const outward = worldVector(view.direction, frame).normalize();
    const rotation = uprightRotation(outward, frame);
    const finish = () => {
      this.cameraAnimation = undefined;
      this.applyCameraPose(target, outward, distance, rotation, zoom);
    };
    if (
      !animate ||
      this.preferences.reduceMotion() ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      finish();
      return;
    }
    const startTarget = controls.target.clone();
    const startDistance = controls.getDistance();
    const startZoom = this.camera.zoom;
    const startRotation = this.camera.quaternion.clone();
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / snapDuration);
      if (t >= 1) {
        finish();
        return;
      }
      const eased = t * t * (3 - 2 * t);
      const currentRotation = startRotation.clone().slerp(rotation, eased);
      this.applyCameraPose(
        startTarget.clone().lerp(target, eased),
        cameraBack.clone().applyQuaternion(currentRotation),
        startDistance + (distance - startDistance) * eased,
        currentRotation,
        startZoom + (zoom - startZoom) * eased,
      );
      this.cameraAnimation = requestAnimationFrame(step);
    };
    this.cameraAnimation = requestAnimationFrame(step);
  }

  private applyCameraPose(
    target: Vector3,
    outward: Vector3,
    distance: number,
    rotation: Quaternion,
    zoom: number,
  ) {
    this.controls!.target.copy(target);
    this.camera.position.copy(target).addScaledVector(outward, distance);
    this.camera.quaternion.copy(rotation);
    if (this.camera.zoom !== zoom) {
      this.camera.zoom = zoom;
      this.camera.updateProjectionMatrix();
    }
    this.draw();
  }

  private beginOrbit() {
    this.cancelCameraAnimation();
    const target = this.controls!.target;
    const outward = this.camera.position.clone().sub(target);
    const distance = outward.length();
    if (outward.clone().cross(this.camera.up).length() > distance * 1e-10) return;
    // OrbitControls moves away from a pole on input. Approach from the frame's front
    // so starting an orbit or a zoom from Bottom does not turn the view upside down.
    const front = worldVector([0, -1, 0], this.navigationFrame());
    this.camera.position
      .copy(target)
      .add(outward.addScaledVector(front, distance * 1e-6).setLength(distance));
  }

  private cancelCameraAnimation() {
    if (this.cameraAnimation === undefined) return;
    cancelAnimationFrame(this.cameraAnimation);
    this.cameraAnimation = undefined;
  }
  begin(event: PointerEvent) {
    this.anchor = new Vector2(event.clientX, event.clientY);
  }
  pick(event: PointerEvent) {
    if (
      !this.renderer ||
      !this.model() ||
      event.button !== 0 ||
      !this.anchor ||
      this.anchor.distanceTo(new Vector2(event.clientX, event.clientY)) > 4
    )
      return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      (2 * (event.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (event.clientY - rect.top)) / rect.height,
    );
    this.ray.setFromCamera(pointer, this.camera);
    this.ray.params.Line = { threshold: this.radius / 60 };
    const mode = this.mode();
    const hit = this.ray.intersectObjects(
      mode === 'edge' ? this.edges.children : this.solid.children,
    )[0];
    this.selected.emit(
      hit
        ? {
            kind: mode,
            id: mode === 'solid' ? this.model()!.display_id : hit.object.userData['id'],
          }
        : null,
    );
  }
  ngOnDestroy() {
    this.cancelCameraAnimation();
    this.observer?.disconnect();
    this.controls?.dispose();
    this.clearGeometry();
    for (const material of [
      this.faceMaterial,
      this.selectedFace,
      this.edgeMaterial,
      this.selectedEdge,
    ])
      material.dispose();
    this.renderer?.dispose();
  }
}
