import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  InjectionToken,
  OnChanges,
  OnDestroy,
  ViewChild,
  computed,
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
  LineLoop,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { DocumentSketch } from '../cad-document/model';
import { xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';
import type { Point } from '../dxf/model';
import type { SketchTool } from '../dxf/sketch-workspace';
import { findSnap } from '../dxf/snapping';
import { cadTheme } from '../ui/canvas-theme';
import { UiPreferences } from '../ui/preferences';
import { EngineeringReferences } from './engineering-references';
import { ModelResult, Pick, PickMode, Vector, modelDocumentId } from './model';
import { OrientationIndicator } from './orientation-indicator';
import { SketchAnnotations, type SketchMark } from './sketch-annotations';
import { NativeSketchGraphics, sketchMillimeters, type SketchDrawing } from './sketch-graphics';
import { SketchPreviews, type SketchPreview } from './sketch-previews';
import { ViewCubeComponent } from './view-cube';
import {
  NavigationFrame,
  ViewOrientation,
  alignedView,
  cameraInNavigationFrame,
  standardViews,
  uprightRotation,
  worldVector,
} from './view-orientations';
import { ViewportDisplayOptions, defaultViewportDisplay } from './viewport-display-settings';
import type {
  SketchViewport,
  SketchInput,
  SketchPointer,
  ViewportCameraState,
  ViewportInteraction,
} from './viewport-controls';

const perspectiveFov = 40;
const snapDuration = 260;
const cameraBack = new Vector3(0, 0, 1);
const worldAxes = ['x', 'y', 'z'] as const;
const emptySceneRadius = 45;

interface ReferenceLabel {
  readonly axis: (typeof worldAxes)[number] | 'origin';
  readonly x: number;
  readonly y: number;
}

interface SketchGesture {
  pointerId: number;
  start: Point;
  last: Point;
  pan: boolean;
  moved: boolean;
}

interface ProjectedMark extends SketchMark {
  x: number;
  y: number;
}

interface AnnotationDrag {
  id: string;
  screen: Point;
  plane: Point;
  move: (id: string, delta: Point) => void;
}

export const SOLID_VIEWPORT_RENDERER = new InjectionToken<() => WebGLRenderer>(
  'Solid viewport renderer factory',
  { factory: () => () => new WebGLRenderer({ antialias: true }) },
);

@Component({
  selector: 'solid-viewport',
  imports: [OrientationIndicator, ViewCubeComponent],
  template: `
    <div
      #canvas
      class="canvas"
      [inert]="pointerBlocked() || (interaction() === 'sketch' && !sketchInput())"
      [attr.data-sketch-tool]="interaction() === 'sketch' && sketchInput() ? sketchTool() : null"
      [attr.aria-label]="interaction() === 'sketch' ? 'XY sketch viewport' : 'CAD model canvas'"
      [attr.aria-busy]="pointerBlocked()"
      (pointerdown)="begin($event)"
      (pointermove)="moveSketchPointer($event)"
      (pointerup)="pick($event)"
      (pointerleave)="leaveSketchPointer()"
      (pointercancel)="cancelPointer()"
      (wheel)="scrollSketch($event)"
      (contextmenu)="sketchMenu($event)"
    ></div>
    @if (unavailable()) {
      <p role="status">
        WebGL 2 is required for the CAD viewport. Kernel measurements remain available.
      </p>
    } @else {
      <div class="reference-labels" aria-hidden="true">
        @for (label of referenceLabels(); track label.axis) {
          <span [attr.data-axis]="label.axis" [style.left.px]="label.x" [style.top.px]="label.y">
            {{ label.axis === 'origin' ? '(0, 0, 0)' : label.axis.toUpperCase() }}
          </span>
        }
      </div>
      @if (display().showIndicator) {
        <t360-orientation-indicator [rotation]="cameraOrientation()" />
      }
      <view-cube
        [hidden]="interaction() === 'sketch'"
        [inert]="pointerBlocked()"
        [rotation]="cameraOrientation()"
        [frame]="navigationFrame()"
        (viewSelected)="snapTo($event)"
        (frameChanged)="setNavigationFrame($event)"
        (home)="home()"
      />
    }
    <div class="sketch-labels" (wheel)="scrollSketch($event)">
      @for (label of sketchLabels(); track label.id) {
        @let offset = annotationOffset(label.annotationId);
        @if (label.annotationId && sketchTool() === 'select') {
          <button type="button" class="sketch-label dimension" [class.boxed]="label.boxed"
            [attr.data-annotation]="label.annotationId"
            [disabled]="pointerBlocked()"
            [style.left.px]="label.x + offset[0]" [style.top.px]="label.y + offset[1]"
            [style.color]="label.color" [style.font-size.px]="label.fontSize"
            (pointerdown)="beginLabelDrag(label.annotationId, $event)"
            (pointermove)="moveLabelDrag($event)" (pointerup)="finishLabelDrag($event)"
            (pointercancel)="clearAnnotationDrag()" (click)="selectAnnotation(label)">
            {{ label.cells[0] }}
          </button>
        } @else {
          <span class="sketch-label" [class]="label.kind" [class.boxed]="label.boxed"
            [style.left.px]="label.x" [style.top.px]="label.y" [style.color]="label.color"
            [style.font-size.px]="label.fontSize" [title]="label.title ?? ''">
            @for (cell of label.cells; track $index) { <span>{{ cell }}</span> }
          </span>
        }
      }
    </div>
    <ng-content />
  `,
  styles: `
    :host {
      display: block;
      position: relative;
      block-size: var(--solid-viewport-height, clamp(400px, 63vh, 850px));
      background: var(--cad-bg);
    }
    .canvas {
      width: 100%;
      height: 100%;
      touch-action: none;
    }
    .canvas[data-sketch-tool='pan'] { cursor: grab; }
    .canvas[data-sketch-tool='pan']:active { cursor: grabbing; }
    .canvas[data-sketch-tool]:not([data-sketch-tool='pan'], [data-sketch-tool='select']) {
      cursor: crosshair;
    }
    :host:has(.canvas[data-sketch-tool]) t360-orientation-indicator {
      inset-block-end: 32px;
    }
    .reference-labels {
      position: absolute;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
    }
    .reference-labels span {
      position: absolute;
      transform: translate(4px, -50%);
      color: var(--cad-muted);
      font: 600 11px/1.1 var(--mono);
      text-shadow:
        0 1px 3px var(--cad-bg),
        0 0 3px var(--cad-bg);
      white-space: nowrap;
    }
    .reference-labels [data-axis='x'] {
      color: var(--cad-world-x);
    }
    .reference-labels [data-axis='y'] {
      color: var(--cad-world-y);
    }
    .reference-labels [data-axis='z'] {
      color: var(--cad-world-z);
    }
    .reference-labels [data-axis='origin'] {
      transform: translate(8px, -50%);
      color: var(--on-cad);
    }
    .reference-labels [data-axis='origin']::before {
      content: '';
      position: absolute;
      top: 50%;
      left: -8px;
      transform: translate(-50%, -50%);
      width: 5px;
      height: 5px;
      border: 1px solid var(--cad-bg);
      border-radius: 50%;
      background: currentColor;
    }
    .sketch-labels {
      position: absolute;
      inset: 0;
      overflow: hidden;
      pointer-events: none;
    }
    .sketch-label {
      position: absolute;
      display: inline-flex;
      padding: 2px 4px;
      transform: translate(-50%, -50%);
      border: 1px solid transparent;
      border-radius: 2px;
      background: var(--cad-bg);
      white-space: pre;
      font-family: var(--mono);
      line-height: 1.15;
    }
    button.sketch-label {
      pointer-events: auto;
      touch-action: none;
      cursor: move;
    }
    .sketch-label.boxed { border-color: currentColor; }
    .sketch-label.engineering {
      transform: translate(0, -50%);
      padding: 0;
    }
    .engineering span { padding: 3px 4px; }
    .engineering span + span { border-inline-start: 1px solid currentColor; }
    .sketch-label.constraint { transform: translate(0, 0); }
    view-cube {
      position: absolute;
      z-index: 1;
      inset-block-start: var(--view-cube-top, 12px);
      inset-inline-end: 12px;
    }
    p {
      position: absolute;
      inset: 1rem 1rem auto;
      color: var(--on-cad);
    }
  `,
})
export class SolidViewport implements AfterViewInit, OnChanges, OnDestroy, SketchViewport {
  model = input<ModelResult | null>(null);
  mode = input<PickMode>('solid');
  selection = input<Pick | null>(null);
  display = input<ViewportDisplayOptions>(defaultViewportDisplay);
  interaction = input<ViewportInteraction>('model');
  pointerBlocked = input(false);
  sketchUnits = input<string | null>(null);
  sketchGrid = input(true);
  committedSketches = input<readonly DocumentSketch[]>([]);
  activeSketchId = input<string | null>(null);
  private readonly visibleSketches = computed(() => this.committedSketches()
    .filter(({ visible }) => visible).map(({ sketch }) => sketch));
  selected = output<Pick | null>();
  planeSelected = output<WorkPlane>();
  @ViewChild('canvas') host!: ElementRef<HTMLDivElement>;
  unavailable = signal(false);
  protected readonly navigationFrame = signal<NavigationFrame>('z-up');
  protected readonly cameraOrientation = signal(
    uprightRotation(worldVector(standardViews.iso.direction, 'z-up'), 'z-up'),
  );
  readonly currentView = computed(() =>
    alignedView(cameraInNavigationFrame(this.cameraOrientation(), this.navigationFrame())),
  );
  private readonly parallelProjection = signal(false);
  readonly orthographic = this.parallelProjection.asReadonly();
  protected readonly referenceLabels = signal<readonly ReferenceLabel[]>([]);
  readonly gridSpacing = signal({
    minor: defaultViewportDisplay.minorSpacing,
    major: defaultViewportDisplay.majorSpacing,
  });
  private readonly preferences = inject(UiPreferences);
  private readonly createRenderer = inject(SOLID_VIEWPORT_RENDERER);
  private scene = new Scene();
  private objects = new Group();
  private solid = new Group();
  private edges = new Group();
  private readonly sketchGraphics = new NativeSketchGraphics();
  private activeSketchDrawing?: SketchDrawing;
  protected readonly sketchInput = signal<SketchInput | undefined>(undefined);
  protected readonly sketchTool = signal<SketchTool>('select');
  private sketchGesture?: SketchGesture;
  private suppressSketchMenu = false;
  private sketchHover?: string;
  private sketchPreview?: SketchPreview;
  protected readonly sketchLabels = signal<readonly ProjectedMark[]>([]);
  private annotationDrag?: AnnotationDrag;
  private readonly labelOffset = signal<Point>([0, 0]);
  private readonly workPlane = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({
    color: 0x69bcc4, transparent: true, opacity: 0.18, depthTest: false, depthWrite: false,
    side: DoubleSide,
  }));
  private readonly planeBorder = new LineLoop(new BufferGeometry().setFromPoints([
    new Vector3(-1, -1, 0), new Vector3(1, -1, 0), new Vector3(1, 1, 0), new Vector3(-1, 1, 0),
  ]), new LineBasicMaterial({ color: 0x80cbd7, depthTest: false, depthWrite: false }));
  private faceMaterial = new MeshStandardMaterial({
    color: 0xaeb2b7,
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
  private edgeMaterial = new LineBasicMaterial({ color: 0x373c43 });
  private selectedEdge = new LineBasicMaterial({ color: 0xffd48a, depthTest: false });
  private readonly sketchFace = this.faceMaterial.clone();
  private readonly sketchEdge = this.edgeMaterial.clone();
  private ray = new Raycaster();
  private readonly xyPlane = new Plane(new Vector3(0, 0, 1));
  private readonly projectionPoint = new Vector3();
  private readonly target = new Vector3();
  private camera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera(
    perspectiveFov,
    1,
    0.01,
    100000,
  );
  private controls?: OrbitControls;
  private renderer?: WebGLRenderer;
  private references?: EngineeringReferences;
  private observer?: ResizeObserver;
  private pixelRatioQuery?: MediaQueryList;
  private readonly onPixelRatioChange = () => {
    this.watchPixelRatio();
    this.resize();
  };
  private cameraAnimation?: number;
  private previous?: ModelResult | null;
  protected anchor?: Vector2;
  private initialized = false;
  private activeInteraction: ViewportInteraction = 'model';
  private modelCamera?: ViewportCameraState;
  private sketchCamera?: ViewportCameraState;
  private radius = 10;
  private orthographicSpan = 10;
  private origin = new Vector3();
  private readonly sketchPreviews = new SketchPreviews(this.sketchGraphics, this.origin);
  private readonly sketchAnnotations = new SketchAnnotations(this.sketchGraphics, this.origin);
  private width = 1;
  private height = 1;
  private pixelRatio = 0;

  ngAfterViewInit() {
    const element = this.host.nativeElement;
    try {
      this.renderer = this.createRenderer();
      element.appendChild(this.renderer.domElement);
    } catch {
      this.unavailable.set(true);
    }
    const theme = cadTheme();
    this.scene.background = new Color(theme.background);
    this.solid.name = 'Solid bodies';
    this.edges.name = 'Solid edges';
    this.workPlane.name = 'XY work plane';
    this.workPlane.renderOrder = 6;
    this.planeBorder.renderOrder = 7;
    this.workPlane.add(this.planeBorder);
    this.sketchFace.color.set(0x8499aa);
    this.sketchFace.transparent = true;
    this.sketchFace.opacity = 0.34;
    this.sketchFace.depthWrite = false;
    this.sketchEdge.transparent = true;
    this.sketchEdge.opacity = 0.53;
    this.sketchEdge.depthWrite = false;
    this.references = new EngineeringReferences({
      gridMinor: theme.grid,
      gridMajor: theme.gridMajor,
      worldX: theme.worldX,
      worldY: theme.worldY,
      worldZ: theme.worldZ,
    });
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(2, -3, 5);
    this.scene.add(
      new HemisphereLight(0xf3fcff, 0x354454, 2),
      light,
      this.objects,
      this.references.group,
      this.workPlane,
      this.sketchGraphics.root,
    );
    this.objects.add(this.solid, this.edges);
    this.camera.position.set(0, -30, 20);
    this.camera.up.copy(worldVector([0, 0, 1], this.navigationFrame()));
    this.camera.lookAt(0, 0, 0);
    this.connectControls();
    this.initialized = true;
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(element);
    }
    this.watchPixelRatio();
    this.resize();
    this.ngOnChanges();
  }

  ngOnChanges() {
    if (!this.initialized) return;
    const result = this.model();
    if (this.previous !== result) {
      const documentId = modelDocumentId(result);
      const sameBody = result && documentId && this.previous?.display_id === result.display_id &&
        modelDocumentId(this.previous) === documentId;
      this.previous = result;
      this.clearGeometry();
      const bounds = this.bounds();
      const originShift = this.origin.clone();
      bounds.getCenter(this.origin);
      originShift.sub(this.origin);
      this.camera.position.add(originShift);
      this.target.add(originShift);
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
      this.radius = bounds.isEmpty()
        ? emptySceneRadius
        : Math.max(0.0001, bounds.getSize(new Vector3()).length() / 2);
      if (this.activeInteraction !== 'sketch' && !sameBody) this.home(false);
    }
    this.updateInteraction();
    if (this.controls) this.controls.enabled = this.ownsModelPointer();
    if (!this.ownsModelPointer()) this.anchor = undefined;
    const selection = this.selection();
    const sketching = this.activeInteraction === 'sketch';
    const muted = sketching && this.display().sketchBodies === 'muted';
    this.objects.visible = !sketching || this.display().sketchBodies !== 'hidden';
    for (const node of this.solid.children as Mesh[]) {
      node.material =
        muted ? this.sketchFace : !sketching && (selection?.kind === 'solid' ||
        (selection?.kind === 'face' && node.userData['id'] === selection.id))
          ? this.selectedFace
          : this.faceMaterial;
    }
    for (const node of this.edges.children as Line[]) {
      node.material =
        muted ? this.sketchEdge : !sketching && selection?.kind === 'edge' && node.userData['id'] === selection.id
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
  private connectControls() {
    this.controls?.dispose();
    if (!this.renderer) return;
    const position = this.camera.position.clone();
    const rotation = this.camera.quaternion.clone();
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target = this.target;
    this.controls.enabled = this.ownsModelPointer();
    // OrbitControls initializes against its default target. Restore the pose we connected it to.
    this.camera.position.copy(position);
    this.camera.quaternion.copy(rotation);
    this.controls.addEventListener('start', () => this.beginOrbit());
    this.controls.addEventListener('change', () => this.draw());
  }

  private watchPixelRatio() {
    this.pixelRatioQuery?.removeEventListener('change', this.onPixelRatioChange);
    this.pixelRatioQuery = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    this.pixelRatioQuery?.addEventListener('change', this.onPixelRatioChange);
  }

  @HostListener('window:resize')
  protected resizeOnWindow() {
    if (this.initialized) this.resize();
  }

  private resize() {
    const { clientWidth, clientHeight } = this.host.nativeElement;
    const width = clientWidth || this.width;
    const height = clientHeight || this.height;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const ratioChanged = pixelRatio !== this.pixelRatio;
    if (ratioChanged) this.renderer?.setPixelRatio(pixelRatio);
    if (ratioChanged || width !== this.width || height !== this.height)
      this.renderer?.setSize(width, height);
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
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
    this.camera.updateMatrixWorld();
    const sketch = this.activeInteraction === 'sketch' ? this.activeSketchDrawing : undefined;
    this.sketchGraphics.showCommitted(this.committedSketches(), this.activeSketchId(), sketch?.sketch.drawing_id, this.origin);
    this.sketchGraphics.committed.visible = this.display().showSketches;
    this.sketchGraphics.showActive(sketch, this.origin);
    const preview = this.activeInteraction === 'sketch' ? this.sketchPreview : undefined;
    this.sketchPreviews.show(preview, this.sketchUnits(), this.origin);
    const visibleHeight = this.camera instanceof OrthographicCamera
      ? 2 * this.orthographicSpan
      : 2 * this.camera.position.distanceTo(this.target) * Math.tan(perspectiveFov * Math.PI / 360);
    const millimetersPerPixel = visibleHeight / (this.height * this.camera.zoom);
    this.sketchGraphics.updateDashes(millimetersPerPixel);
    if (this.renderer) this.projectSketchLabels(sketch, 1 / millimetersPerPixel);
    this.workPlane.visible = this.activeInteraction === 'select-sketch-plane';
    if (this.workPlane.visible) {
      this.workPlane.position.copy(this.origin).negate();
      this.workPlane.scale.setScalar(Math.max(20, this.radius * 1.25));
      this.workPlane.updateMatrixWorld();
    }
    if (this.renderer && this.references) {
      const display = this.activeInteraction === 'sketch'
        ? { ...this.display(), showGrid: this.sketchGrid() }
        : this.display();
      this.references.update(this.camera, this.target, this.origin, this.height, display);
      const spacing = this.references.spacing;
      const reported = this.gridSpacing();
      if (spacing.minor !== reported.minor || spacing.major !== reported.major)
        this.gridSpacing.set(spacing);
      this.projectReferenceLabels(display, this.references.axisTips);
      this.renderer.render(this.scene, this.camera);
    }
  }

  private get sketchUnitScale() {
    return sketchMillimeters(this.sketchUnits());
  }

  drawActiveSketch(drawing: SketchDrawing | undefined) {
    this.activeSketchDrawing = drawing;
    if (this.initialized) this.draw();
  }

  drawSketchPreview(preview: SketchPreview | undefined) {
    this.sketchPreview = preview;
    if (this.initialized) this.draw();
  }

  get pixelsPerUnit() {
    return this.sketchUnitScale * this.height * this.camera.zoom / (2 * this.orthographicSpan);
  }

  attachSketch(input: SketchInput) {
    this.sketchInput.set(input);
    return () => {
      if (this.sketchInput() !== input) return;
      this.sketchInput.set(undefined);
      this.cancelPointer();
      this.activeSketchDrawing = undefined;
      this.sketchPreview = undefined;
      if (this.initialized) this.draw();
    };
  }

  setSketchTool(tool: SketchTool) {
    this.sketchTool.set(tool);
    this.setSketchHover();
  }

  planeToScreen([x, y]: Point): Point {
    const unit = this.sketchUnitScale;
    const projected = this.projectionPoint.set(
      x * unit - this.origin.x, y * unit - this.origin.y, -this.origin.z,
    ).project(this.camera);
    return [(projected.x + 1) * this.width / 2, (1 - projected.y) * this.height / 2];
  }

  private projectSketchLabels(sketch: SketchDrawing | undefined, scale: number) {
    const labels: ProjectedMark[] = [];
    const marks = this.sketchAnnotations.update(
      this.visibleSketches(), sketch, this.display().showSketches, this.origin, scale,
    );
    for (const mark of marks) {
      const unit = sketchMillimeters(mark.units);
      const point = this.projectionPoint.set(mark.position[0] * unit - this.origin.x,
        mark.position[1] * unit - this.origin.y, -this.origin.z).project(this.camera);
      if (Math.abs(point.z) > 1 || Math.abs(point.x) > 1.15 || Math.abs(point.y) > 1.15) continue;
      labels.push({ ...mark, x: (point.x + 1) * this.width / 2, y: (1 - point.y) * this.height / 2 });
    }
    if (labels.length || this.sketchLabels().length) this.sketchLabels.set(labels);
  }

  screenToPlane([x, y]: Point): Point | null {
    this.ray.setFromCamera(new Vector2(2 * x / this.width - 1, 1 - 2 * y / this.height), this.camera);
    this.xyPlane.constant = this.origin.z;
    const point = this.ray.ray.intersectPlane(this.xyPlane, this.projectionPoint);
    const unit = this.sketchUnitScale;
    return point ? [(point.x + this.origin.x) / unit, (point.y + this.origin.y) / unit] : null;
  }

  private projectReferenceLabels(display: ViewportDisplayOptions, tips: readonly Vector3[]) {
    const point = new Vector3();
    const project = (position: Vector3) => {
      point.copy(position).project(this.camera);
      return new Vector2(((point.x + 1) * this.width) / 2, ((1 - point.y) * this.height) / 2);
    };
    const visible = (position: Vector2) =>
      Math.abs(point.z) <= 1 &&
      position.x >= 0 &&
      position.x <= this.width &&
      position.y >= 0 &&
      position.y <= this.height;

    const labels: ReferenceLabel[] = [];
    const origin = project(this.origin.clone().negate());
    if (display.showOrigin && visible(origin))
      labels.push({ axis: 'origin', x: origin.x, y: origin.y });
    if (display.showAxes) {
      for (const [index, axis] of worldAxes.entries()) {
        const tip = project(tips[index]);
        // An axis viewed end-on shares the origin in screen space.
        if (visible(tip) && tip.distanceTo(origin) > 20) labels.push({ axis, x: tip.x, y: tip.y });
      }
    }
    this.referenceLabels.set(labels);
  }
  private bounds() {
    const model = this.model();
    const body = model?.features.find((item) => item.id === model.display_id);
    return body ? new Box3(new Vector3(...body.minimum), new Vector3(...body.maximum)) : new Box3();
  }

  saveCamera(): ViewportCameraState {
    return {
      position: this.camera.position.clone().add(this.origin).toArray(),
      target: this.target.clone().add(this.origin).toArray(),
      rotation: this.camera.quaternion.toArray(),
      frame: this.navigationFrame(),
      orthographic: this.orthographic(),
      halfHeight: this.orthographicSpan,
      zoom: this.camera.zoom,
      near: this.camera.near,
      far: this.camera.far,
    };
  }

  restoreCamera(state: ViewportCameraState) {
    if (!this.initialized) return;
    if (this.activeInteraction === 'sketch' &&
        (!state.orthographic || state.frame !== 'z-up' || state.target[2] !== 0 ||
          state.position[0] !== state.target[0] || state.position[1] !== state.target[1] ||
          state.position[2] <= 0 || state.rotation.some((value, i) => value !== (i === 3 ? 1 : 0))))
      return;
    this.cancelCameraAnimation();
    if (state.orthographic !== this.orthographic()) {
      this.camera = state.orthographic
        ? new OrthographicCamera(-1, 1, 1, -1)
        : new PerspectiveCamera(perspectiveFov);
      this.parallelProjection.set(state.orthographic);
    }
    this.navigationFrame.set(state.frame);
    this.target.fromArray(state.target).sub(this.origin);
    this.camera.position.fromArray(state.position).sub(this.origin);
    this.camera.up.copy(worldVector([0, 0, 1], state.frame));
    this.camera.quaternion.fromArray(state.rotation);
    this.camera.near = state.near;
    this.camera.far = state.far;
    this.camera.zoom = state.zoom;
    this.orthographicSpan = state.halfHeight;
    this.connectControls();
    this.resize();
  }

  projection(orthographic: boolean) {
    if (this.activeInteraction === 'sketch' || orthographic === this.orthographic()) return;
    const state = this.saveCamera();
    const distance = this.camera.position.distanceTo(this.target);
    const perspectiveSpan = distance * Math.tan((perspectiveFov * Math.PI) / 360);
    const oldSpan = state.orthographic ? this.orthographicSpan : perspectiveSpan;
    const newSpan = orthographic ? this.orthographicSpan : perspectiveSpan;
    this.restoreCamera({
      ...state, orthographic, zoom: distance > 0 ? state.zoom * newSpan / oldSpan : state.zoom,
    });
  }

  /** Align the camera normal to world XY, with +X right and +Y up. */
  alignToSketchPlane() {
    const state = this.saveCamera();
    const [x, y] = state.target;
    const distance = this.camera.position.distanceTo(this.target);
    const bounds = this.bounds();
    const z = Math.max(distance, bounds.max.z + this.radius, 1);
    const far = Math.max(2 * z, z - bounds.min.z + this.radius);
    const span = state.orthographic ? state.halfHeight : distance * Math.tan(Math.PI * perspectiveFov / 360);
    this.restoreCamera({
      position: [x, y, z], target: [x, y, 0], rotation: [0, 0, 0, 1], frame: 'z-up',
      orthographic: true, halfHeight: span / state.zoom, zoom: 1, near: z / 10000, far,
    });
  }

  private updateInteraction() {
    const next = this.interaction();
    const last = this.activeInteraction;
    if (next === last) return;
    const previous = this.saveCamera();
    this.activeInteraction = next;
    if (next === 'sketch') {
      this.modelCamera = previous;
      if (this.sketchCamera) this.restoreCamera(this.sketchCamera);
      else this.alignToSketchPlane();
    } else if (last === 'sketch') {
      this.cancelPointer();
      this.sketchCamera = previous;
      if (this.modelCamera) this.restoreCamera(this.modelCamera);
    }
  }

  private ownsModelPointer() {
    return this.activeInteraction !== 'sketch' && !this.pointerBlocked();
  }

  /** Apply orbit angles in radians. Only the model view can orbit. */
  orbitBy(horizontal: number, vertical: number) {
    if (!this.ownsModelPointer() || !this.controls) return;
    this.beginOrbit();
    this.controls.rotateLeft(horizontal);
    this.controls.rotateUp(vertical);
  }

  panBy([x, y]: Point) {
    if (this.pointerBlocked() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.activeInteraction !== 'sketch') {
      this.cancelCameraAnimation();
      this.controls?.pan(x, y);
    } else {
      const mmPerPixel = 2 * this.orthographicSpan / (this.camera.zoom * this.height);
      this.translateXY(-x * mmPerPixel, y * mmPerPixel);
      this.draw();
    }
  }

  zoomBy(factor: number, anchor: Point = [this.width / 2, this.height / 2]) {
    if (this.pointerBlocked() || !Number.isFinite(factor) || factor <= 0) return;
    if (this.activeInteraction !== 'sketch') {
      this.cancelCameraAnimation();
      this.controls?.dollyIn(1 / factor);
    } else {
      const before = this.screenToPlane(anchor);
      this.camera.zoom = Math.max(1e-6, Math.min(1e6, this.camera.zoom * factor));
      this.camera.updateProjectionMatrix();
      const after = this.screenToPlane(anchor);
      if (before && after)
        this.translateXY((before[0] - after[0]) * this.sketchUnitScale, (before[1] - after[1]) * this.sketchUnitScale);
      this.draw();
    }
  }

  fitSketch(bounds?: { minimum: Point; maximum: Point }, units = this.sketchUnits()) {
    if (this.activeInteraction !== 'sketch') return;
    const { minimum, maximum } = bounds ?? { minimum: [0, 0], maximum: [0, 0] };
    const unit = sketchMillimeters(units);
    const x = (minimum[0] + maximum[0]) * unit / 2;
    const y = (minimum[1] + maximum[1]) * unit / 2;
    const unitsPerPixel = bounds ? Math.max(
      Math.max(maximum[0] - minimum[0], 1) / Math.max(1, this.width - 100),
      Math.max(maximum[1] - minimum[1], 1) / Math.max(1, this.height - 100),
    ) : 0.25;
    this.translateXY(x - this.origin.x - this.target.x, y - this.origin.y - this.target.y);
    this.orthographicSpan = unitsPerPixel * unit * this.height / 2;
    this.camera.zoom = 1;
    this.resize();
  }

  private translateXY(x: number, y: number) {
    this.target.x += x;
    this.target.y += y;
    this.camera.position.x += x;
    this.camera.position.y += y;
  }

  view(view: keyof typeof standardViews) {
    this.snapTo(standardViews[view]);
  }

  protected snapTo(view: ViewOrientation) {
    if (!this.ownsModelPointer()) return;
    if (view.id === 'top') {
      this.setNavigationFrame('z-up');
      this.projection(true);
    }
    this.moveCamera(view, this.target.clone(), this.camera.position.distanceTo(this.target), this.camera.zoom);
  }

  home(animate = true) {
    if (this.activeInteraction === 'sketch') return;
    const box = this.bounds();
    const center = box.getCenter(new Vector3()).sub(this.origin);
    this.radius = box.isEmpty()
      ? emptySceneRadius
      : Math.max(0.0001, box.getSize(new Vector3()).length() / 2);
    const fit = Math.max(1, this.height / this.width);
    this.orthographicSpan = this.radius * 1.2 * fit;
    this.camera.near = this.radius / 1000;
    this.camera.far = this.radius * Math.max(100, 8 * fit);
    this.resize();
    this.moveCamera(standardViews.iso, center, this.radius * 3.3 * fit, 1, animate);
  }

  protected setNavigationFrame(frame: NavigationFrame) {
    if (!this.ownsModelPointer() || frame === this.navigationFrame()) return;
    this.cancelCameraAnimation();
    this.navigationFrame.set(frame);
    this.camera.up.copy(worldVector([0, 0, 1], frame));
    this.camera.quaternion.copy(uprightRotation(this.camera.position.clone().sub(this.target), frame));
    this.connectControls();
    this.draw();
  }

  private moveCamera(
    view: ViewOrientation,
    target: Vector3,
    distance: number,
    zoom: number,
    animate = true,
  ) {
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
    const startTarget = this.target.clone();
    const startDistance = this.camera.position.distanceTo(this.target);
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
    this.target.copy(target);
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
    const target = this.target;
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
    const input = this.activeSketchInput();
    if (input) {
      this.suppressSketchMenu = false;
      const pan = event.button === 1 || event.button === 2 || this.sketchTool() === 'pan';
      if (!pan && event.button !== 0) return;
      if (pan) event.preventDefault();
      const point = this.eventPoint(event);
      this.sketchGesture = { pointerId: event.pointerId, start: point, last: point, pan, moved: false };
      if (event.isTrusted) (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
      if (!pan) {
        const pointer = this.sketchPointer(event, point);
        if (pointer.annotationId) this.beginAnnotationDrag(pointer.annotationId, point);
        input.pointerDown(pointer);
      }
      return;
    }
    if (this.ownsModelPointer() && event.button === 0)
      this.anchor = new Vector2(event.clientX, event.clientY);
  }

  protected moveSketchPointer(event: PointerEvent) {
    const input = this.activeSketchInput();
    const gesture = this.sketchGesture;
    if (!input || (gesture && gesture.pointerId !== event.pointerId)) return;
    const point = this.eventPoint(event);
    if (gesture) {
      const [dx, dy] = [point[0] - gesture.last[0], point[1] - gesture.last[1]];
      gesture.last = point;
      gesture.moved ||= Math.hypot(point[0] - gesture.start[0], point[1] - gesture.start[1]) > 4;
      if (gesture.pan) {
        this.panBy([dx, dy]);
        this.suppressSketchMenu ||= gesture.moved;
        return;
      }
      if (this.annotationDrag && gesture.moved) {
        this.updateAnnotationOffset(point);
        return;
      }
    }
    const pointer = this.sketchPointer(event, point);
    this.setSketchHover(this.sketchTool() === 'select' ? pointer.entityId : undefined);
    input.pointerMove(pointer);
  }

  protected leaveSketchPointer() {
    if (this.sketchGesture) return;
    this.setSketchHover();
    this.activeSketchInput()?.pointerLeave();
  }

  protected cancelPointer() {
    this.anchor = undefined;
    this.sketchGesture = undefined;
    this.clearAnnotationDrag();
    this.setSketchHover();
    this.sketchInput()?.pointerLeave();
  }

  protected scrollSketch(event: WheelEvent) {
    if (!this.activeSketchInput() || event.deltaY === 0) return;
    event.preventDefault();
    this.zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, this.eventPoint(event));
  }

  protected sketchMenu(event: MouseEvent) {
    const input = this.activeSketchInput();
    if (!input) return;
    event.preventDefault();
    if (!this.suppressSketchMenu) input.contextMenu(event);
    this.suppressSketchMenu = false;
  }

  private activeSketchInput() {
    return this.activeInteraction === 'sketch' && !this.pointerBlocked() && !this.unavailable()
      ? this.sketchInput() : undefined;
  }

  private eventPoint(event: MouseEvent): Point {
    const rect = (this.renderer?.domElement ?? this.host.nativeElement).getBoundingClientRect();
    return [
      (event.clientX - rect.left) * this.width / (rect.width || this.width),
      (event.clientY - rect.top) * this.height / (rect.height || this.height),
    ];
  }

  private sketchPointer(event: PointerEvent, point: Point): SketchPointer {
    const local = this.screenToPlane(point);
    const sketch = this.activeSketchDrawing?.sketch;
    const hidden = new Set(sketch?.hidden_layers);
    const annotationId = local && this.sketchTool() === 'select'
      ? this.sketchAnnotations.hit(local, 5 / this.pixelsPerUnit) : undefined;
    const entityId = local && sketch ? findSnap(local,
      sketch.entities.filter((entity) => !hidden.has(entity.layer)), this.pixelsPerUnit, 6,
      ['nearest', 'endpoint', 'center'],
    )?.entityId : undefined;
    return {
      point, entityId, annotationId, background: !entityId && !annotationId,
      shiftKey: event.shiftKey, button: event.button,
    };
  }

  protected annotationOffset(id?: string): Point {
    return id && this.annotationDrag?.id === id ? this.labelOffset() : [0, 0];
  }

  protected beginLabelDrag(id: string, event: PointerEvent) {
    if (event.button !== 0 || !this.activeSketchInput()) return;
    this.beginAnnotationDrag(id, this.eventPoint(event));
    if (event.isTrusted && this.annotationDrag)
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  protected moveLabelDrag(event: PointerEvent) {
    this.updateAnnotationOffset(this.eventPoint(event));
  }

  protected finishLabelDrag(event: PointerEvent) {
    this.endAnnotationDrag(this.eventPoint(event));
  }

  protected selectAnnotation(label: ProjectedMark) {
    this.activeSketchInput()?.click({ point: [label.x, label.y], annotationId: label.annotationId });
  }

  protected clearAnnotationDrag() {
    if (!this.annotationDrag) return;
    this.annotationDrag = undefined;
    this.labelOffset.set([0, 0]);
  }

  private beginAnnotationDrag(id: string, screen: Point) {
    const move = this.activeSketchDrawing?.moveAnnotation;
    const plane = this.screenToPlane(screen);
    if (move && plane) this.annotationDrag = { id, screen, plane, move };
  }

  private updateAnnotationOffset(point: Point) {
    const drag = this.annotationDrag;
    if (drag) this.labelOffset.set([point[0] - drag.screen[0], point[1] - drag.screen[1]]);
  }

  private endAnnotationDrag(point: Point): boolean {
    const drag = this.annotationDrag;
    if (!drag) return false;
    this.clearAnnotationDrag();
    if (!this.activeSketchInput() || Math.hypot(point[0] - drag.screen[0], point[1] - drag.screen[1]) <= 4)
      return false;
    const plane = this.screenToPlane(point);
    if (!plane) return false;
    drag.move(drag.id, [plane[0] - drag.plane[0], plane[1] - drag.plane[1]]);
    return true;
  }

  private setSketchHover(entityId?: string) {
    if (this.sketchHover === entityId) return;
    this.sketchHover = entityId;
    if (this.activeSketchDrawing) this.drawActiveSketch({ ...this.activeSketchDrawing, hoverId: entityId });
  }

  pick(event: PointerEvent) {
    if (this.activeInteraction === 'sketch') {
      const gesture = this.sketchGesture;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      this.sketchGesture = undefined;
      if (this.endAnnotationDrag(this.eventPoint(event))) return;
      const input = this.activeSketchInput();
      if (!input || gesture.pan) return;
      const pointer = this.sketchPointer(event, this.eventPoint(event));
      input.pointerUp(pointer);
      if (!gesture.moved) input.click(pointer);
      return;
    }
    const anchor = this.anchor;
    this.anchor = undefined;
    if (
      !this.ownsModelPointer() ||
      !this.renderer ||
      event.button !== 0 ||
      !anchor ||
      anchor.distanceTo(new Vector2(event.clientX, event.clientY)) > 4
    )
      return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      (2 * (event.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (event.clientY - rect.top)) / rect.height,
    );
    this.ray.setFromCamera(pointer, this.camera);
    if (this.activeInteraction === 'select-sketch-plane') {
      if (this.ray.intersectObject(this.workPlane, false).length) this.planeSelected.emit(xyWorkPlane);
      return;
    }
    if (!this.model()) return;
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
    this.initialized = false;
    this.sketchInput.set(undefined);
    this.cancelCameraAnimation();
    this.observer?.disconnect();
    this.pixelRatioQuery?.removeEventListener('change', this.onPixelRatioChange);
    this.controls?.dispose();
    this.references?.dispose();
    this.sketchGraphics.dispose();
    this.workPlane.geometry.dispose();
    this.workPlane.material.dispose();
    this.planeBorder.geometry.dispose();
    this.planeBorder.material.dispose();
    this.clearGeometry();
    for (const material of [
      this.faceMaterial,
      this.selectedFace,
      this.edgeMaterial,
      this.selectedEdge,
      this.sketchFace,
      this.sketchEdge,
    ])
      material.dispose();
    this.renderer?.dispose();
  }
}
