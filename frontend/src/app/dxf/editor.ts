import {
  AfterViewInit,
  ChangeDetectorRef,
  DestroyRef,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  inject,
  output,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { from, map, switchMap } from 'rxjs';
import { UiIcon } from '../ui/icon';
import { UiState } from '../ui/state';
import { cadTheme } from '../ui/canvas-theme';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import Konva from 'konva';
import { CadDraftService } from '../cad-draft.service';
import { ProjectWorkspace } from '../accounts/projects';
import { errorMessage } from '../accounts/session';
import { WorkspaceStorage } from '../core/workspace-storage';
import { InlineLoader } from '../loading/inline-loader';
import { trackLoading } from '../loading/loading-operation';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingService } from '../loading/loading.service';

import {
  Annotation,
  ANNOTATION_LAYER,
  Entity,
  FeatureRole,
  Point,
  Sketch,
  defaultStyle,
  emptySketch,
  newEntity as entity,
  normalizeSketch,
  polylineSegments,
} from './model';
import {
  autoDimension,
  makeAnnotation,
  syncAnnotations,
  removeOrphanAnnotations,
  annotationText,
  placeAnnotation,
  textBounds,
  checkAnnotationCollisions,
} from './annotations';
import { dimensionGroup } from './dimension-renderer';
import {
  entitiesInWindow,
  findSnap,
  orthogonalPoint,
  SnapCandidate,
  snapPriority,
} from './snapping';
import {
  arcMethods,
  ArcMethod,
  createArc,
  continueArc,
  continuationFrame,
  arcPreview,
  parseCoordinate,
  polygonPoints,
  rectanglePoints,
  validPoint,
  validVertices,
} from './drawing-tools';
import { geometryError } from './geometry-validation';
import { extendLine, finishCorner, offsetCurve, splitLine, trimLine } from './line-edit';
import { copiesGeometry, isTransformTool, pivotTool, transformed } from './transform';
import { GeometryPanel } from './geometry-panel';
import { Measurement, cadError } from './geometry-api';
import { GeometryStudy } from './geometry-study';
import { ConstraintPanel } from './constraint-panel';
import { ConstraintAction, ConstraintResult, constraintStatusLabels } from './constraint-types';
import { pruneEngineeringAnnotations } from '../gdt/model';
import { engineeringSymbols } from '../gdt/render';
import { finishIssues, isSketchTool, isViewTool, SketchTool } from './sketch-workspace';
import { RibbonAction, RibbonState, SketchRibbon } from './sketch-ribbon';
export type { Entity } from './model';

@Component({
  selector: 'dxf-editor',
  imports: [
    FormsModule,
    UiIcon,
    UiState,
    SketchRibbon,
    GeometryPanel,
    GeometryStudy,
    ConstraintPanel,
    InlineLoader,
    LoadingOverlay,
  ],
  templateUrl: './editor.html',
  styleUrl: './editor.scss',
})
export class DxfEditor implements AfterViewInit, OnDestroy {
  @ViewChild('canvas') canvas!: ElementRef<HTMLDivElement>;
  cad = inject(CadDraftService);
  private storage = inject(WorkspaceStorage);
  private readonly scope = this.storage.scope();
  private projects = inject(ProjectWorkspace);
  private destroyRef = inject(DestroyRef);
  analyze = output<void>();
  private http = inject(HttpClient);
  private changeDetector = inject(ChangeDetectorRef);
  private readonly loading = inject(LoadingService);
  readonly drawingLoading = this.loading.visible('sketch');
  readonly drawingPending = this.loading.pending('sketch');
  readonly exporting = this.loading.visible('sketch-export');
  readonly saving = this.loading.visible('sketch-save');
  readonly savePending = this.loading.pending('sketch-save');
  stage!: Konva.Stage;
  private drawing!: Konva.Layer;
  private interaction?: Konva.Layer;
  private selectionWindow: { start: Point; end: Point } | null = null;
  private skipClick = false;
  private trimPreview: Point[] = [];
  private observer?: ResizeObserver;
  sketch: Sketch = emptySketch();
  geometryVersion = 0;
  geometryMeasurement: Measurement | null = null;
  geometryStudyOpen = false;
  constraintResult: ConstraintResult | null = null;
  constraintStatusLabels = constraintStatusLabels;
  private emptyConstraints = [];
  get constraints() {
    return this.sketch.constraints ?? this.emptyConstraints;
  }
  annotationLayer = ANNOTATION_LAYER;
  selectedAnnotation = '';
  angularFirst = '';
  selectionIds: string[] = [];
  settingsOpen = false;
  explorerLimit = 100;
  @HostListener('window:resize') adaptPanels() {
    if (window.innerWidth < 1200) this.rightPanelOpen = false;
    if (window.innerWidth < 900) this.leftPanelOpen = false;
  }
  leftPanelOpen = typeof window === 'undefined' || window.innerWidth >= 900;
  rightPanelOpen = typeof window === 'undefined' || window.innerWidth >= 1200;
  saveStatus = 'Unsaved changes';
  private savedSnapshot = '';
  private theme = cadTheme();
  get selectedCount() {
    return this.selectedAnnotation
      ? 1
      : this.sketch.entities.filter(
          (e) => this.selectionIds.includes(e.id) || e.id === this.selected,
        ).length;
  }
  get annotationIssues() {
    return this.sketch.annotations.filter((a) => a.status !== 'valid').length;
  }
  layerEntityCount(layer: string) {
    return (
      this.sketch.entities.filter((e) => e.layer === layer).length +
      this.sketch.annotations.filter((a) => a.layer === layer).length
    );
  }
  inspectEntity(id: string) {
    this.selected = id;
    this.selectionIds = [id];
    this.selectedAnnotation = '';
    this.rightPanelOpen = true;
    this.render();
  }
  snapshotGeometry = () => {
    this.synchronizeAnnotations();
    this.cad.capture(this.sketch, this.name);
    return this.sketch;
  };
  highlightGeometry(ids: string[]) {
    this.selectionIds = ids;
    this.selected = ids[0] || '';
    this.selectedAnnotation = '';
    this.rightPanelOpen = true;
    this.setTool('select');
  }
  showMeasurement(measurement: Measurement) {
    this.geometryMeasurement = measurement;
    this.geometryStudyOpen = false;
    this.render();
  }
  clearMeasurement() {
    this.geometryMeasurement = null;
    this.geometryStudyOpen = false;
    this.render();
  }
  setFeatureRole(id: string, role: FeatureRole | null) {
    if (!this.requireEditing()) return;
    const item = this.sketch.entities.find((e) => e.id === id);
    if (!item || item.construction || (item.feature_role ?? null) === role) return;
    this.checkpoint();
    item.feature_role = role;
    item.revision = (item.revision ?? 1) + 1;
    this.modelChanged();
  }
  geometryIsConstrained(id: string) {
    return this.constraints.some((c) => c.refs.some((ref) => ref.entity_id === id));
  }
  solveConstraints(request: ConstraintAction) {
    if (this.busy || (!request.check && !this.requireEditing())) return;
    this.synchronizeAnnotations();
    this.busy = true;
    const { check, ...operation } = request;
    this.http
      .post<ConstraintResult>('/api/v1/sketches/solve', { sketch: this.sketch, ...operation })
      .pipe(
        trackLoading(this.loading, {
          scope: 'sketch',
          type: 'constraint-solving',
          variant: 'sketch',
          message: check ? 'Checking sketch constraints…' : 'Solving sketch constraints…',
          blocking: true,
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.busy = false;
          if (!check && result.status !== 'conflicting' && result.status !== 'unsatisfiable') {
            this.checkpoint();
            const changed = new Map(result.changed_entities.map((item) => [item.id, item]));
            this.sketch.entities = this.sketch.entities.map((item) => changed.get(item.id) ?? item);
            this.sketch.constraints = result.constraints;
            this.modelChanged();
          }
          this.constraintResult = result;
          this.message =
            check && result.changed_entities.length
              ? 'The sketch needs to be solved to satisfy its stored constraints.'
              : constraintStatusLabels[result.status];
          this.render();
        },
        error: (error) => {
          this.busy = false;
          this.message = cadError(error, 'Could not solve the sketch constraints.');
          this.render();
        },
      });
  }
  get propertyMeasurements() {
    const e = this.current;
    if (!e) return [];
    if (e.type === 'line')
      return [
        {
          label: 'Length',
          value: Math.hypot(e.points[1][0] - e.points[0][0], e.points[1][1] - e.points[0][1]),
        },
      ];
    if (e.type === 'circle') return [{ label: 'Diameter', value: e.radius * 2 }];
    return [];
  }
  zoomBy(factor: number) {
    if (!this.stage) return;
    const x = this.stage.width() / 2,
      y = this.stage.height() / 2;
    const world: Point = [(x - this.offset[0]) / this.zoom, (this.offset[1] - y) / this.zoom];
    this.zoom = Math.max(0.02, Math.min(200, this.zoom * factor));
    this.offset = [x - world[0] * this.zoom, y + world[1] * this.zoom];
    this.render();
  }
  annotationStyle = defaultStyle();
  annotationPrecision = 2;
  annotationText = annotationText;
  tool: SketchTool = 'select';
  get canEdit() {
    return !this.busy && this.sketch.edit_state !== 'finished';
  }
  get finished() {
    return this.sketch.edit_state === 'finished';
  }
  finishErrors: string[] = [];
  get ribbonState(): RibbonState {
    return {
      tool: this.tool,
      busy: this.busy,
      canEdit: this.canEdit,
      finished: this.finished,
      selectedCount: this.selectedCount,
      arcMethod: this.arcMethod,
      construction: this.construction,
      grid: this.grid,
      dimensionsVisible: !this.hidden.has(ANNOTATION_LAYER),
    };
  }
  ribbonAction(action: RibbonAction) {
    switch (action) {
      case 'start':
        this.fresh();
        break;
      case 'edit':
        this.editSketch();
        break;
      case 'finish':
        this.finishSketch();
        break;
      case 'selectAll':
        this.selectAll();
        break;
      case 'delete':
        this.remove();
        break;
      case 'properties':
        this.rightPanelOpen = true;
        break;
      case 'fit':
        this.fit();
        break;
      case 'dimensions':
        this.toggleLayer(ANNOTATION_LAYER);
        break;
    }
  }
  drawingPoints: Point[] = [];
  private modifyIds: string[] = [];
  private continuationId = '';
  transformAmount = 30;
  patternCount = 2;
  editSize = 1;
  get transformTool() {
    return isTransformTool(this.tool);
  }
  get onePointTransform() {
    return pivotTool(this.tool);
  }
  get sizedEdit() {
    return ['offset', 'fillet', 'chamfer'].includes(this.tool);
  }
  get lineEdit() {
    return ['trim', 'extend', 'split'].includes(this.tool);
  }
  arcMethods = arcMethods;
  arcMethod: ArcMethod = (() => {
    try {
      const saved = localStorage.getItem('t360-arc-method');
      return arcMethods.find((m) => m === saved) || '3-Point';
    } catch {
      return '3-Point';
    }
  })();
  arcMenuOpen = false;
  arcScalar = 90;
  arcClockwise = false;
  coordinateInput = '';
  construction = false;
  circleSize = 10;
  circleSizeMode: 'radius' | 'diameter' = 'radius';
  polygonSides = 6;
  contextMenu: { x: number; y: number } | null = null;
  get scalarArc() {
    return ![
      '3-Point',
      'Start, Center, End',
      'Center, Start, End',
      'Start, End, Direction',
    ].includes(this.arcMethod);
  }
  get arcScalarLabel() {
    return this.arcMethod.endsWith('Length')
      ? 'Chord length'
      : this.arcMethod.endsWith('Radius')
        ? 'Radius'
        : 'Signed sweep (degrees)';
  }
  get drawingPrompt() {
    if (this.tool === 'continueArc')
      return 'Place the end of a tangent arc continuing from the selected line or CCW arc end.';
    if (this.tool === 'threePointCircle') {
      return [
        'Place the first point on the circle.',
        'Place a second point on the circle.',
        'Place a third point on the circle.',
      ][this.drawingPoints.length];
    }
    if (this.tool === 'centerRectangle' || this.tool === 'polygon')
      return this.start ? 'Place a vertex or enter its exact coordinates.' : 'Place the center.';
    if (this.onePointTransform) return 'Enter a value and place the pivot.';
    if (this.tool === 'mirror')
      return this.start
        ? 'Place the second point on the mirror axis.'
        : 'Place the first point on the mirror axis.';
    if (this.transformTool)
      return this.start
        ? 'Place the destination point or enter a relative offset.'
        : 'Place the base point.';
    if (this.tool === 'trim')
      return 'Click the portion of a line to remove. Visible geometry supplies the cutting edges.';
    if (this.tool === 'extend')
      return 'Click near the line endpoint to extend to the first visible boundary.';
    if (this.tool === 'split') return 'Click inside a line to split it at that point.';
    if (this.tool === 'polyline')
      return 'Click vertices · Enter: finish · C: close · Backspace: undo vertex · Esc: cancel';
    if (['line', 'rectangle', 'circle', 'measure'].includes(this.tool))
      return this.start
        ? 'Place the second point or enter @length<angle. Backspace: reset first point · Esc: cancel.'
        : 'Place the first point or enter exact X,Y coordinates. Esc: cancel.';
    if (this.tool !== 'arc') return '';
    const n = this.drawingPoints.length;
    if (!n)
      return this.arcMethod.startsWith('Center, Start,')
        ? 'Place the center.'
        : 'Place the start point.';
    if (n === 1)
      return this.arcMethod === '3-Point'
        ? 'Place a point on the arc.'
        : this.arcMethod.startsWith('Center, Start,')
          ? 'Place the start point.'
          : this.arcMethod.startsWith('Start, Center,')
            ? 'Place the center.'
            : 'Place the end point.';
    return this.scalarArc
      ? `Enter ${this.arcScalarLabel.toLowerCase()}, then Create arc (or click canvas).`
      : this.arcMethod === 'Start, End, Direction'
        ? 'Place a point along the tangent leaving the start.'
        : this.arcMethod === '3-Point'
          ? 'Place the end point.'
          : 'Place the end direction; it is projected onto the circle.';
  }
  selected = '';
  name = 'Untitled drawing';
  message = 'Choose a tool. Click two points to draw or measure.';
  busy = false;
  snap = true;
  gridSnap = true;
  orthogonal = false;
  snapTolerance = 8;
  snapCandidate: SnapCandidate | null = null;
  grid = true;
  activeLayer = 'Geometry';
  newLayer = '';
  extraLayers: string[] = [];
  history: string[] = [];
  future: string[] = [];
  start: Point | null = null;
  cursor: Point = [0, 0];
  zoom = 4;
  offset: Point = [100, 400];
  get layers() {
    return [
      ...new Set([
        'Geometry',
        ANNOTATION_LAYER,
        ...this.sketch.layers,
        ...this.extraLayers,
        this.activeLayer,
        ...this.sketch.entities.map((e) => e.layer),
      ]),
    ];
  }
  get geometryLayers() {
    return this.layers.filter((l) => l !== ANNOTATION_LAYER);
  }
  get hidden() {
    return new Set(this.sketch.hidden_layers);
  }
  get dimensionTypes(): Annotation['type'][] {
    const a = this.currentAnnotation;
    if (!a) return [];
    return ['radius', 'diameter'].includes(a.type)
      ? this.sketch.entities.find((e) => e.id === a.refs[0])?.type === 'circle'
        ? ['radius', 'diameter']
        : ['radius']
      : a.type === 'angular'
        ? ['angular']
        : ['horizontal', 'vertical', 'aligned'];
  }
  get currentAnnotation() {
    return this.sketch.annotations.find((a) => a.id === this.selectedAnnotation);
  }
  get current() {
    return this.sketch.entities.find((e) => e.id === this.selected);
  }
  resumeDrawing() {
    const state = this.cad.drawing();
    if (state) {
      this.sketch = normalizeSketch(structuredClone(state.sketch));
      this.modelChanged();
      this.name = state.name;
      this.savedSnapshot = JSON.stringify({ name: this.name, sketch: this.sketch });
      const saved = this.projects.active()?.project_data;
      const savedDrawing = saved?.drawing_name === state.name &&
        saved.sketch?.drawing_id === state.sketch.drawing_id && saved.sketch?.revision === state.sketch.revision;
      this.saveStatus = this.cad.storageError() ? 'Storage unavailable' : this.scope.accountId
        ? savedDrawing ? 'Saved to project' : 'Project workspace draft'
        : 'Saved in this browser';
    }
    const highlight = this.cad.highlight();
    if (highlight) {
      this.rightPanelOpen = true;
      this.selectionIds = highlight.ids;
      this.selected = highlight.ids[0] || '';
      this.selectedAnnotation = highlight.annotation || '';
      this.geometryMeasurement = highlight.measurement ?? null;
      const layers = [
        ...this.sketch.entities.filter((e) => highlight.ids.includes(e.id)).map((e) => e.layer),
        ANNOTATION_LAYER,
      ];
      if (!highlight.measurement)
        this.sketch.hidden_layers = this.sketch.hidden_layers.filter((l) => !layers.includes(l));
      this.cad.highlight.set(null);
    }
  }
  ngAfterViewInit() {
    this.resumeDrawing();
    this.stage = new Konva.Stage({ container: this.canvas.nativeElement, width: 800, height: 600 });
    this.drawing = new Konva.Layer();
    this.stage.add(this.drawing);
    this.interaction = new Konva.Layer({ listening: false });
    this.stage.add(this.interaction);
    this.stage.on('click tap', (ev) => {
      this.click(ev);
      this.changeDetector.markForCheck();
    });
    this.stage.on('contextmenu', (ev) => {
      this.openPolylineMenu(ev.evt);
      this.changeDetector.markForCheck();
    });
    this.stage.on('mousedown', (ev) => {
      this.skipClick = false;
      if (this.tool !== 'select' || this.busy || ev.evt.button !== 0 || ev.target !== this.stage)
        return;
      const point = this.world(false);
      this.selectionWindow = { start: point, end: point };
    });
    this.stage.on('mousemove', (ev) => {
      const sketchPoint = this.world(!this.lineEdit && this.tool !== 'select');
      this.cursor = sketchPoint;
      if (this.selectionWindow) this.selectionWindow.end = sketchPoint;
      if (this.lineEdit)
        this.trimPreview =
          this.lineEditAt(ev.target.attrs['entityId'] || '', sketchPoint)?.preview ?? [];
      this.renderInteraction();
      this.changeDetector.markForCheck();
    });
    this.stage.on('mouseup', (ev) => {
      const window = this.selectionWindow;
      this.selectionWindow = null;
      if (!window || this.tool !== 'select' || this.busy) return;
      const finish = this.world(false);
      if (Math.hypot(finish[0] - window.start[0], finish[1] - window.start[1]) * this.zoom < 5)
        return;
      const hidden = this.hidden;
      const hit = entitiesInWindow(
        this.sketch.entities.filter((e) => !hidden.has(e.layer)),
        window.start,
        finish,
        finish[0] < window.start[0],
      );
      this.selectionIds = ev.evt.shiftKey ? [...new Set([...this.selectionIds, ...hit])] : hit;
      this.selectedAnnotation = '';
      this.selected = this.selectionIds.at(-1) || '';
      this.skipClick = true;
      this.render();
    });
    this.stage.on('mouseleave', () => {
      this.snapCandidate = null;
      this.selectionWindow = null;
      this.trimPreview = [];
      this.renderInteraction(false);
    });
    this.stage.on('wheel', (ev) => {
      ev.evt.preventDefault();
      const p = this.stage.getPointerPosition()!;
      const world = [(p.x - this.offset[0]) / this.zoom, (this.offset[1] - p.y) / this.zoom];
      this.zoom = Math.max(0.02, Math.min(200, this.zoom * (ev.evt.deltaY < 0 ? 1.15 : 1 / 1.15)));
      this.offset = [p.x - world[0] * this.zoom, p.y + world[1] * this.zoom];
      this.render();
    });
    this.stage.on('dragend', (ev) => {
      if (ev.target === this.stage) {
        this.offset = [this.offset[0] + this.stage.x(), this.offset[1] + this.stage.y()];
        this.stage.position({ x: 0, y: 0 });
        this.render();
      }
    });
    this.observer = new ResizeObserver(() => {
      this.stage.size({
        width: this.canvas.nativeElement.clientWidth,
        height: this.canvas.nativeElement.clientHeight,
      });
      this.render();
    });
    this.observer.observe(this.canvas.nativeElement);
    this.fit();
  }
  ngOnDestroy() {
    if (this.scope === this.storage.scope()) this.snapshotGeometry();
    this.observer?.disconnect();
    this.stage?.destroy();
  }
  finishSketch() {
    if (!this.canEdit) return;
    if (this.start || this.drawingPoints.length) {
      this.message = 'Finish or cancel the current drawing operation before finishing the sketch.';
      return;
    }
    this.finishErrors = finishIssues(this.sketch);
    if (this.finishErrors.length) {
      this.message = 'Resolve invalid geometry and dimension references before finishing.';
      this.changeDetector.markForCheck();
      return;
    }
    this.checkpoint();
    this.sketch.edit_state = 'finished';
    this.setTool('select');
    this.modelChanged();
    this.cad.capture(this.sketch, this.name);
    this.message = 'Sketch finished on XY. Select Edit Sketch to change geometry.';
  }
  editSketch() {
    if (this.busy || !this.finished) return;
    this.checkpoint();
    this.sketch.edit_state = 'editing';
    this.finishErrors = [];
    this.setTool('select');
    this.modelChanged();
    this.cad.capture(this.sketch, this.name);
    this.message = 'Editing sketch on XY.';
  }
  private requireEditing() {
    if (this.canEdit) return true;
    this.message = this.busy
      ? 'Wait for the current operation to finish.'
      : 'Select Edit Sketch before modifying geometry or dimensions.';
    return false;
  }
  setTool(tool: string) {
    if (!isSketchTool(tool)) {
      this.message = 'This sketch tool is not implemented.';
      return;
    }
    if (!isViewTool(tool) && !this.requireEditing()) return;
    if (tool === 'continueArc') {
      const selected = this.current;
      if (!selected || this.selectionIds.length !== 1 || !['line', 'arc'].includes(selected.type)) {
        this.message = 'Select one line or arc to continue tangentially.';
        return;
      }
      this.continuationId = selected.id;
    }
    this.modifyIds = [];
    if (isTransformTool(tool) || ['offset', 'fillet', 'chamfer'].includes(tool)) {
      this.modifyIds = this.sketch.entities
        .filter((item) => this.selectionIds.includes(item.id) && !this.hidden.has(item.layer))
        .map((item) => item.id);
      if (!this.modifyIds.length) {
        this.message = 'Select visible geometry first.';
        return;
      }
      const copies = tool === 'offset' || (isTransformTool(tool) && copiesGeometry(tool));
      if (!copies && this.modifyIds.some((id) => this.geometryIsConstrained(id))) {
        this.message = 'Edit the driving constraints or make a free copy to move.';
        return;
      }
    }
    if (tool === 'rotate') this.transformAmount = 30;
    if (tool === 'scale') this.transformAmount = 2;
    this.tool = tool;
    this.selectionWindow = null;
    this.trimPreview = [];
    if (!isViewTool(tool) || tool === 'measure') this.leftPanelOpen = true;
    this.start = null;
    this.drawingPoints = [];
    this.contextMenu = null;
    this.arcMenuOpen = false;
    this.snapCandidate = null;
    this.angularFirst = '';
    this.stage?.draggable(tool === 'pan');
    this.message =
      tool === 'select'
        ? 'Select geometry to edit its properties.'
        : tool === 'pan'
          ? 'Drag the canvas to pan. Scroll to zoom.'
          : ['dimension', 'diameter', 'radius', 'angular'].includes(tool)
            ? 'Click geometry to annotate. Angular: click two lines.'
            : this.drawingPrompt || 'Click the first point, then the second point.';
    this.render();
  }
  world(applySnap = true): Point {
    const p = this.stage.getPointerPosition() || { x: 0, y: 0 };
    let value: Point = [(p.x - this.offset[0]) / this.zoom, (this.offset[1] - p.y) / this.zoom];
    const ortho = this.orthogonal && ['line', 'polyline'].includes(this.tool) && this.start;
    const hidden = this.hidden;
    if (ortho) value = orthogonalPoint(ortho, value);
    this.snapCandidate =
      this.snap && applySnap
        ? findSnap(
            value,
            this.sketch.entities.filter((e) => !hidden.has(e.layer)),
            this.zoom,
            this.snapTolerance,
            this.gridSnap ? snapPriority : snapPriority.filter((k) => k !== 'grid'),
            1,
            this.start && (this.tool === 'line' || this.tool === 'polyline')
              ? this.start
              : undefined,
          )
        : null;
    if (this.snapCandidate && ortho) {
      const projected = orthogonalPoint(ortho, this.snapCandidate.point);
      if (
        Math.hypot(
          projected[0] - this.snapCandidate.point[0],
          projected[1] - this.snapCandidate.point[1],
        ) > 1e-9
      )
        this.snapCandidate = null;
    }
    return this.snapCandidate?.point || value;
  }
  screen(p: Point): Point {
    return [p[0] * this.zoom + this.offset[0], this.offset[1] - p[1] * this.zoom];
  }
  click(ev: Konva.KonvaEventObject<MouseEvent>) {
    if (ev.evt?.button && ev.evt.button !== 0) return;
    if (this.busy || this.tool === 'pan') return;
    if (this.sizedEdit) return;
    if (this.skipClick) {
      this.skipClick = false;
      return;
    }
    this.contextMenu = null;
    const geometryId = ev.target.attrs['entityId'] || '';
    if (this.lineEdit) {
      this.applyLineEdit(geometryId, this.world(false));
      return;
    }
    if (['dimension', 'diameter', 'radius', 'angular'].includes(this.tool)) {
      this.dimensionClick(geometryId);
      return;
    }
    if (this.tool === 'select') {
      this.selectedAnnotation = ev.target.attrs['annotationId'] || '';
      this.selected = geometryId;
      if (geometryId && ev.evt?.shiftKey) {
        this.selectionIds = this.selectionIds.includes(geometryId)
          ? this.selectionIds.filter((id) => id !== geometryId)
          : [...this.selectionIds, geometryId];
        this.selected = this.selectionIds.at(-1) || '';
      } else this.selectionIds = geometryId ? [geometryId] : [];
      this.render();
      return;
    }
    const point = this.world();
    this.cursor = point;
    this.addDrawingPoint(point);
  }
  private addTwoPoint(point: Point) {
    if (!this.start) {
      this.start = [...point];
      this.cursor = point;
      this.message = this.drawingPrompt;
      this.renderInteraction();
      return;
    }
    const first = this.start;
    const length = Math.hypot(point[0] - first[0], point[1] - first[1]);
    if (this.tool === 'measure') {
      this.message = `Distance: ${length.toFixed(4)} ${this.sketch.units || '(units unspecified)'} · ΔX ${(point[0] - first[0]).toFixed(3)} · ΔY ${(point[1] - first[1]).toFixed(3)}`;
      this.start = null;
      this.render();
      return;
    }
    if (this.transformTool) {
      this.commitTransform(first, point);
      return;
    }
    let item: Entity;
    if (this.tool === 'circle') item = entity('circle', [first], length);
    else if (['rectangle', 'centerRectangle', 'polygon'].includes(this.tool)) {
      try {
        const points =
          this.tool === 'polygon'
            ? polygonPoints(first, point, this.polygonSides)
            : rectanglePoints(first, point, this.tool === 'centerRectangle');
        item = { ...entity('polyline', points), closed: true };
      } catch (error) {
        this.message = (error as Error).message;
        return;
      }
    } else item = entity('line', [first, point]);
    this.commitDrawing(item);
  }
  private transformPreview(start: Point, end: Point) {
    if (!isTransformTool(this.tool)) return [];
    const original = this.sketch.entities.filter((item) => this.modifyIds.includes(item.id));
    const copies = copiesGeometry(this.tool)
      ? original.length * (this.tool === 'pattern' ? this.patternCount - 1 : 1)
      : 0;
    if (this.sketch.entities.length + copies > 10000)
      throw Error('This operation would exceed the 10,000 entity limit.');
    return transformed(original, this.tool, start, end, this.transformAmount, this.patternCount);
  }
  private commitTransform(start: Point, end: Point) {
    if (!isTransformTool(this.tool)) return;
    if (!copiesGeometry(this.tool) && this.modifyIds.some((id) => this.geometryIsConstrained(id))) {
      this.message = 'Edit the driving constraints or make a free copy to transform.';
      return;
    }
    let entities: Entity[];
    try {
      entities = this.transformPreview(start, end);
      if (!entities.length || entities.some(geometryError))
        throw Error('The transformation would exceed the supported geometry limits.');
    } catch (error) {
      this.message = (error as Error).message;
      return;
    }
    this.checkpoint();
    if (copiesGeometry(this.tool)) {
      const copies = entities.map((item) => this.copyGeometry(item));
      this.sketch.entities.push(...copies);
      this.selectionIds = copies.map((item) => item.id);
    } else {
      const changes = new Map(
        entities.map((item) => [item.id, { ...item, revision: (item.revision ?? 1) + 1 }]),
      );
      this.sketch.entities = this.sketch.entities.map((item) => changes.get(item.id) ?? item);
      this.selectionIds = this.modifyIds;
    }
    this.selected = this.selectionIds[0];
    this.selectedAnnotation = '';
    this.setTool('select');
    this.message = 'Geometry transformed.';
    this.modelChanged();
  }
  private copyGeometry(item: Entity): Entity {
    const { id, revision } = entity(item.type, item.points);
    return {
      ...item,
      id,
      revision,
      source_handle: undefined,
      source_type: undefined,
      feature_role: null,
    };
  }
  applyLineEdit(id: string, point: Point) {
    if (!this.requireEditing()) return;
    if (this.geometryIsConstrained(id)) {
      this.message = 'Remove the constraints on this line before editing it.';
      return;
    }
    const result = this.lineEditAt(id, point);
    if (!result) {
      this.message =
        this.tool === 'split'
          ? 'Choose an interior point of a line.'
          : this.tool === 'extend'
            ? 'No visible boundary intersects that endpoint extension.'
            : 'Click a line segment between intersections or between an intersection and an endpoint.';
      return;
    }
    const { target, fragments } = result;
    if (
      fragments.some((points) => geometryError({ ...target, points })) ||
      (fragments.length > 1 && this.sketch.entities.length >= 10000)
    ) {
      this.message = 'The edit would exceed the supported geometry limits.';
      return;
    }
    this.checkpoint();
    target.points = fragments[0];
    target.revision = (target.revision ?? 1) + 1;
    const second = fragments[1];
    if (second) this.sketch.entities.push(this.copyGeometry({ ...target, points: second }));
    this.selected = id;
    this.selectionIds = [id];
    this.selectedAnnotation = '';
    this.trimPreview = [];
    this.message =
      this.tool === 'split'
        ? 'Line split.'
        : this.tool === 'extend'
          ? 'Line extended.'
          : 'Line trimmed.';
    this.modelChanged();
  }
  private lineEditAt(id: string, point: Point) {
    const hidden = this.hidden;
    const target = this.sketch.entities.find((item) => item.id === id && !hidden.has(item.layer));
    if (!target || this.geometryIsConstrained(id)) return null;
    const cutters = this.sketch.entities.filter((item) => !hidden.has(item.layer));
    const fragments =
      this.tool === 'split'
        ? splitLine(target, point)
        : this.tool === 'extend'
          ? extendLine(target, point, cutters)
          : trimLine(target, point, cutters);
    if (!fragments?.length) return null;
    const [a, b] = target.points;
    const [first, second] = fragments;
    const preview =
      this.tool === 'split'
        ? [first[1]]
        : this.tool === 'extend'
          ? first[0] === a
            ? [b, first[1]]
            : [a, first[0]]
          : first[0] === a
            ? [first[1], second?.[0] ?? b]
            : [a, first[0]];
    return { target, fragments, preview };
  }
  private sizedCandidates() {
    const selected = this.modifyIds.flatMap(
      (id) => this.sketch.entities.find((item) => item.id === id) ?? [],
    );
    if (this.tool === 'offset') {
      if (selected.length !== 1) throw Error('Select one line, circle or arc to offset.');
      return [offsetCurve(selected[0], this.editSize)];
    }
    if (selected.length !== 2 || (this.tool !== 'fillet' && this.tool !== 'chamfer'))
      throw Error('Select two lines that share an endpoint.');
    return finishCorner(selected[0], selected[1], this.tool, this.editSize);
  }
  applySizedEdit() {
    if (!this.sizedEdit || !this.requireEditing()) return;
    if (this.tool !== 'offset' && this.modifyIds.some((id) => this.geometryIsConstrained(id))) {
      this.message = 'Remove the corner lines’ constraints before changing their endpoints.';
      return;
    }
    let candidates: Entity[];
    try {
      candidates = this.sizedCandidates();
      if (candidates.some(geometryError) || this.sketch.entities.length >= 10000)
        throw Error('The operation would exceed the supported geometry limits.');
    } catch (error) {
      this.message = (error as Error).message;
      return;
    }
    this.checkpoint();
    const added = this.copyGeometry(candidates.pop()!);
    const replacements = new Map(
      candidates.map((item) => [item.id, { ...item, revision: (item.revision ?? 1) + 1 }]),
    );
    this.sketch.entities = [
      ...this.sketch.entities.map((item) => replacements.get(item.id) ?? item),
      added,
    ];
    this.selectionIds = [added.id];
    this.selected = added.id;
    this.selectedAnnotation = '';
    const operation = this.tool;
    this.setTool('select');
    this.message = operation === 'offset' ? 'Offset curve created.' : 'Corner updated.';
    this.modelChanged();
  }
  chooseArcMethod(method: ArcMethod) {
    this.arcMethod = method;
    try {
      localStorage.setItem('t360-arc-method', method);
    } catch {
      /* Preference remains usable in memory. */
    }
    this.setTool('arc');
  }
  openPolylineMenu(event: MouseEvent) {
    if (this.tool !== 'polyline') return;
    event.preventDefault();
    this.contextMenu = {
      x: Math.max(0, Math.min(event.clientX, window.innerWidth - 190)),
      y: Math.max(0, Math.min(event.clientY, window.innerHeight - 190)),
    };
  }
  refreshDrawingPreview() {
    this.renderInteraction();
  }
  addDrawingPoint(point: Point) {
    if (this.tool !== 'measure' && !this.requireEditing()) return;
    if (this.busy || !validPoint(point)) {
      this.message = 'Enter finite coordinates within ±1e9.';
      return;
    }
    if (this.tool === 'continueArc') {
      try {
        const arc = this.continuation(point);
        if (this.commitDrawing({ ...entity('arc', arc.points, arc.radius), ...arc })) {
          this.setTool('select');
          this.message = 'Tangent arc created.';
        }
      } catch (error) {
        this.message = (error as Error).message;
      }
      return;
    }
    if (this.onePointTransform) {
      this.commitTransform(point, point);
      return;
    }
    if (
      this.transformTool ||
      ['line', 'rectangle', 'centerRectangle', 'polygon', 'circle', 'measure'].includes(this.tool)
    ) {
      this.addTwoPoint(point);
      return;
    }
    if (this.tool === 'polyline') {
      const last = this.drawingPoints.at(-1);
      if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) <= 1e-8) {
        this.message = 'Zero-length segments are not allowed.';
        return;
      }
      if (this.drawingPoints.length >= 10000) {
        this.message = 'Maximum 10,000 vertices.';
        return;
      }
      this.drawingPoints.push([...point]);
      this.start = point;
    } else if (this.tool === 'arc' || this.tool === 'threePointCircle') {
      if (this.drawingPoints.length < 2) {
        if (
          this.drawingPoints.length &&
          Math.hypot(point[0] - this.drawingPoints[0][0], point[1] - this.drawingPoints[0][1]) <=
            1e-8
        ) {
          this.message = 'Choose distinct points.';
          return;
        }
        this.drawingPoints.push([...point]);
      } else {
        if (this.tool === 'arc') this.finishArc(this.scalarArc ? undefined : point);
        else {
          try {
            const circle = createArc('3-Point', [...this.drawingPoints, point]);
            this.commitDrawing(entity('circle', circle.points, circle.radius));
          } catch {
            this.message = 'Use three distinct points on the circle that do not lie on one line.';
          }
        }
        return;
      }
    }
    this.cursor = point;
    this.message = this.drawingPrompt;
    this.renderInteraction();
  }
  submitCoordinate() {
    if (this.tool === 'arc' && this.scalarArc && this.drawingPoints.length === 2) {
      this.message = `Enter ${this.arcScalarLabel.toLowerCase()} in the parameter field, then Create arc.`;
      return;
    }
    try {
      const origin =
        this.tool === 'continueArc'
          ? continuationFrame(this.continuationSource()).start
          : this.drawingPoints.at(-1) || this.start || undefined;
      this.addDrawingPoint(parseCoordinate(this.coordinateInput, origin, this.sketch.units));
      this.coordinateInput = '';
    } catch (error) {
      this.message = (error as Error).message;
    }
  }
  private continuation(point: Point) {
    return continueArc(this.continuationSource(), point);
  }
  private continuationSource() {
    const source = this.sketch.entities.find((item) => item.id === this.continuationId);
    if (!source) throw Error('Select a source line or arc again.');
    return source;
  }
  finishCircle() {
    if (!this.requireEditing()) return;
    if (this.tool !== 'circle' || !this.start || this.busy) return;
    const radius = this.circleSize / (this.circleSizeMode === 'diameter' ? 2 : 1);
    this.commitDrawing(entity('circle', [[...this.start]], radius));
  }
  finishPolyline(closed = false) {
    if (!this.requireEditing()) return;
    if (this.tool !== 'polyline' || this.busy) return;
    const points = this.drawingPoints.map((p) => [...p] as Point);
    if (
      closed &&
      points.length > 1 &&
      Math.hypot(points[0][0] - points.at(-1)![0], points[0][1] - points.at(-1)![1]) <= 1e-8
    )
      points.pop();
    if (!validVertices(points, closed)) {
      this.message = closed
        ? 'Closing needs at least three distinct vertices and nonzero segments.'
        : 'A polyline needs at least two vertices and nonzero segments.';
      return;
    }
    const item = entity('polyline', points);
    item.closed = closed;
    this.commitDrawing(item);
  }
  undoVertex() {
    this.drawingPoints.pop();
    this.start = this.tool === 'polyline' ? this.drawingPoints.at(-1) || null : null;
    this.contextMenu = null;
    this.message = this.drawingPrompt;
    this.renderInteraction();
  }
  finishArc(third?: Point) {
    if (!this.requireEditing()) return;
    if (this.tool !== 'arc' || this.drawingPoints.length !== 2 || this.busy) return;
    try {
      const geometry = createArc(
        this.arcMethod,
        third ? [...this.drawingPoints, third] : this.drawingPoints,
        this.arcScalar,
        this.arcClockwise,
      );
      this.commitDrawing({ ...entity('arc', geometry.points, geometry.radius), ...geometry });
    } catch (error) {
      this.message = (error as Error).message;
    }
  }
  private commitDrawing(item: Entity) {
    if (!this.requireEditing()) return false;
    if (this.sketch.entities.length >= 10000) {
      this.message = 'Maximum 10,000 sketch entities.';
      return false;
    }
    const error = geometryError(item);
    if (error) {
      this.message = error;
      return false;
    }
    this.checkpoint();
    item.layer = this.activeLayer === ANNOTATION_LAYER ? 'Geometry' : this.activeLayer;
    item.revision = 1;
    item.construction = this.construction;
    this.sketch.layers = [...new Set([...this.sketch.layers, item.layer])];
    if (item.type === 'polyline') item.segments = polylineSegments(item.points, item.closed);
    this.sketch.entities.push(item);
    this.selected = item.id;
    this.selectionIds = [item.id];
    this.selectedAnnotation = '';
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    this.snapCandidate = null;
    this.message = `${item.type} created. ${this.drawingPrompt}`;
    this.modelChanged();
    return true;
  }
  editPolylineVertex(index: number, action: 'add' | 'remove') {
    if (!this.requireEditing()) return;
    const item = this.current;
    if (!item || item.type !== 'polyline' || index < 0 || index >= item.points.length) return;
    if (this.geometryIsConstrained(item.id)) {
      this.message = 'Remove this polyline’s constraints before changing its vertices.';
      return;
    }
    const points = item.points.map((p) => [...p] as Point);
    if (action === 'remove') points.splice(index, 1);
    else {
      const a = points[index],
        b = points[(index + 1) % points.length];
      // At an open end, extend the last segment by half its length.
      const previous = points[Math.max(0, index - 1)];
      points.splice(
        index + 1,
        0,
        !item.closed && index === points.length - 1
          ? [a[0] + (a[0] - previous[0]) / 2, a[1] + (a[1] - previous[1]) / 2]
          : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      );
    }
    if (!validVertices(points, item.closed)) {
      this.message = 'Vertex edit would create invalid or zero-length segments.';
      return;
    }
    this.checkpoint();
    item.points = points;
    item.segments = polylineSegments(points, item.closed);
    item.revision = (item.revision || 1) + 1;
    this.modelChanged();
  }
  checkpoint() {
    this.history.push(JSON.stringify(this.sketch));
    if (this.history.length > 100) this.history.shift();
    this.future = [];
  }
  undo() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    const value = this.history.pop();
    if (!value) return;
    this.future.push(JSON.stringify(this.sketch));
    this.sketch = normalizeSketch(JSON.parse(value));
    this.selected = '';
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.setTool('select');
    this.modelChanged();
  }
  redo() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    const value = this.future.pop();
    if (!value) return;
    this.history.push(JSON.stringify(this.sketch));
    this.sketch = normalizeSketch(JSON.parse(value));
    this.selected = '';
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.setTool('select');
    this.modelChanged();
  }
  remove() {
    if (!this.requireEditing()) return;
    if (this.busy) return;
    if (this.currentAnnotation) {
      this.checkpoint();
      this.sketch.annotations = this.sketch.annotations.filter(
        (a) => a.id !== this.selectedAnnotation,
      );
      this.selectedAnnotation = '';
      this.modelChanged();
      return;
    }
    const ids = new Set([...this.selectionIds, this.selected]);
    if (!this.sketch.entities.some((e) => ids.has(e.id))) return;
    this.checkpoint();
    this.sketch.entities = this.sketch.entities.filter((e) => !ids.has(e.id));
    if (this.sketch.constraints)
      this.sketch.constraints = this.constraints.filter((c) =>
        c.refs.every((ref) => !ids.has(ref.entity_id)),
      );
    this.selected = '';
    this.selectionIds = [];
    this.modelChanged();
  }
  selectAll() {
    this.selectionIds = this.sketch.entities
      .filter((e) => !this.hidden.has(e.layer))
      .map((e) => e.id);
    this.selected = this.selectionIds[0] || '';
    this.selectedAnnotation = '';
    this.render();
  }
  setConstruction(value: boolean) {
    if (!this.requireEditing()) return;
    if (!this.current || this.busy || !!this.current.construction === value) return;
    this.checkpoint();
    this.current.construction = value;
    this.current.revision = (this.current.revision || 1) + 1;
    this.modelChanged();
  }
  property(field: string, raw: string, index = 0, axis = 0) {
    if (!this.requireEditing()) return;
    const current = this.current;
    if (!current || this.busy) return;
    if (field !== 'layer' && this.geometryIsConstrained(current.id)) {
      this.message = 'Use the driving constraints to change this entity’s geometry.';
      this.render();
      return;
    }
    const candidate = structuredClone(current);
    const value = Number(raw);
    if (field !== 'layer' && (!raw.trim() || !Number.isFinite(value))) {
      this.message = 'Enter a finite geometry value.';
      return;
    }
    if (field === 'point') {
      if (!candidate.points[index] || ![0, 1].includes(axis)) return;
      candidate.points[index][axis] = value;
    } else if (field === 'radius') candidate.radius = value;
    else if (field === 'start_angle' || field === 'end_angle') candidate[field] = value;
    else if (field === 'layer') candidate.layer = raw === ANNOTATION_LAYER ? 'Geometry' : raw;
    else return;
    const error = geometryError(candidate);
    if (error) {
      this.message = error;
      return;
    }
    if (JSON.stringify(candidate) === JSON.stringify(current)) return;
    this.checkpoint();
    candidate.revision = (current.revision || 1) + 1;
    if (candidate.type === 'polyline')
      candidate.segments = polylineSegments(candidate.points, candidate.closed);
    this.sketch.entities = this.sketch.entities.map((e) => (e.id === current.id ? candidate : e));
    this.modelChanged();
  }
  toggleLayer(layer: string) {
    this.checkpoint();
    this.sketch.hidden_layers = this.hidden.has(layer)
      ? this.sketch.hidden_layers.filter((l) => l !== layer)
      : [...this.sketch.hidden_layers, layer];
    this.modelChanged();
  }
  addLayer() {
    if (!this.requireEditing()) return;
    if (!/^[\w .-]{1,100}$/.test(this.newLayer)) {
      this.message = 'Layer names use letters, numbers, spaces, dots, dashes or underscores.';
      return;
    }
    this.checkpoint();
    this.sketch.layers = [...new Set([...this.layers, this.newLayer])];
    this.activeLayer = this.newLayer === ANNOTATION_LAYER ? 'Geometry' : this.newLayer;
    this.newLayer = '';
    this.modelChanged();
  }
  changeUnits(value: string) {
    if (!this.requireEditing()) return;
    this.checkpoint();
    this.sketch.units = value || null;
    this.message = 'Units reassigned; coordinate values are unchanged (physical size may change).';
    this.modelChanged();
  }
  fresh() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    this.checkpoint();
    this.sketch = emptySketch();
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.extraLayers = [];
    this.activeLayer = 'Geometry';
    this.selected = '';
    this.name = 'Untitled drawing';
    this.setTool('select');
    this.modelChanged();
  }
  demo() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    this.checkpoint();
    const border = entity('polyline', [
      [0, 0],
      [120, 0],
      [120, 80],
      [0, 80],
    ]);
    border.closed = true;
    this.sketch = normalizeSketch({
      units: 'mm',
      entities: [
        border,
        ...[
          [15, 15],
          [105, 15],
          [105, 65],
          [15, 65],
        ].map((p) => entity('circle', [p as Point], 5)),
        entity('circle', [[60, 40]], 20),
      ],
    });
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.name = 'Mounting plate';
    this.setTool('select');
    this.modelChanged();
    this.fit();
  }
  fit() {
    if (!this.stage) return;
    const points = this.sketch.entities.flatMap((e) =>
      e.type === 'circle' || e.type === 'arc'
        ? [
            [e.points[0][0] - e.radius, e.points[0][1] - e.radius],
            [e.points[0][0] + e.radius, e.points[0][1] + e.radius],
          ]
        : e.points,
    );
    for (const a of this.sketch.annotations) {
      const b = textBounds(a);
      points.push([b[0], b[1]], [b[2], b[3]]);
    }
    if (!points.length) {
      this.zoom = 4;
      this.offset = [100, 400];
      this.render();
      return;
    }
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const p of points) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    this.zoom = Math.min(
      Math.max(100, this.stage.width() - 100) / Math.max(maxX - minX, 1),
      Math.max(100, this.stage.height() - 100) / Math.max(maxY - minY, 1),
    );
    this.offset = [
      (this.stage.width() - (minX + maxX) * this.zoom) / 2,
      (this.stage.height() + (minY + maxY) * this.zoom) / 2,
    ];
    this.render();
  }
  private synchronizeAnnotations() {
    removeOrphanAnnotations(this.sketch);
    pruneEngineeringAnnotations(this.sketch);
    if (this.selectedAnnotation && !this.currentAnnotation) this.selectedAnnotation = '';
    syncAnnotations(this.sketch);
  }
  private modelChanged() {
    this.geometryVersion++;
    this.geometryMeasurement = null;
    this.geometryStudyOpen = false;
    this.constraintResult = null;
    this.synchronizeAnnotations();
    checkAnnotationCollisions(this.sketch);
    this.finishErrors = [];
    this.render();
  }
  render() {
    if (this.saveStatus !== 'Storage unavailable')
      this.saveStatus =
        this.savedSnapshot === JSON.stringify({ name: this.name, sketch: this.sketch })
          ? 'Saved in this browser'
          : 'Unsaved changes';
    this.changeDetector.markForCheck();
    if (!this.drawing) {
      this.renderInteraction();
      return;
    }
    this.drawing.destroyChildren();
    const width = this.stage.width(),
      height = this.stage.height();
    let step = 10 * this.zoom;
    while (step < 24) step *= 10;
    while (step > 180) step /= 10;
    if (this.grid) {
      for (let x = ((this.offset[0] % step) + step) % step; x < width; x += step)
        this.drawing.add(
          new Konva.Line({
            points: [x, 0, x, height],
            stroke: this.theme.grid,
            strokeWidth: 1,
            listening: false,
          }),
        );
      for (let y = ((this.offset[1] % step) + step) % step; y < height; y += step)
        this.drawing.add(
          new Konva.Line({
            points: [0, y, width, y],
            stroke: this.theme.grid,
            strokeWidth: 1,
            listening: false,
          }),
        );
    }
    this.drawing.add(
      new Konva.Line({
        points: [0, this.offset[1], width, this.offset[1]],
        stroke: this.theme.axisX,
        listening: false,
      }),
    );
    this.drawing.add(
      new Konva.Line({
        points: [this.offset[0], 0, this.offset[0], height],
        stroke: this.theme.axisY,
        listening: false,
      }),
    );
    for (const item of this.sketch.entities) {
      if (this.hidden.has(item.layer) && !this.geometryMeasurement?.entity_ids.includes(item.id))
        continue;
      const highlighted =
        item.id === this.selected ||
        this.selectionIds.includes(item.id) ||
        this.geometryMeasurement?.entity_ids.includes(item.id);
      const options = {
        dash: item.construction ? [8, 5] : [],
        stroke: highlighted ? this.theme.selected : this.theme.geometry,
        strokeWidth: highlighted ? 2.5 : 1.5,
        hitStrokeWidth: 12,
        entityId: item.id,
      };
      let node: Konva.Shape;
      if (item.type === 'circle') {
        const p = this.screen(item.points[0]);
        node = new Konva.Circle({ ...options, x: p[0], y: p[1], radius: item.radius * this.zoom });
      } else {
        let points = item.points;
        if (item.type === 'arc') {
          let sweep = (item.end_angle - item.start_angle + 360) % 360;
          if (!sweep) sweep = 360;
          points = Array.from({ length: 97 }, (_, i) => {
            const a = ((item.start_angle + (sweep * i) / 96) * Math.PI) / 180;
            return [
              item.points[0][0] + item.radius * Math.cos(a),
              item.points[0][1] + item.radius * Math.sin(a),
            ] as Point;
          });
        }
        node = new Konva.Line({
          ...options,
          points: points.flatMap((p) => this.screen(p)),
          closed: item.closed,
        });
      }
      if (this.tool === 'select') {
        node.on('mouseenter', () => {
          node.stroke(this.theme.selected);
          this.stage.container().style.cursor = 'pointer';
          this.drawing.batchDraw();
        });
        node.on('mouseleave', () => {
          node.stroke(options.stroke);
          this.stage.container().style.cursor = '';
          this.drawing.batchDraw();
        });
      }
      this.drawing.add(node);
    }
    if (!this.hidden.has(ANNOTATION_LAYER)) {
      const designations = new Map(
        this.sketch.gdt?.flatMap((item) =>
          item.kind === 'dimension_designation'
            ? [[item.annotation_id, item.designation] as const]
            : [],
        ),
      );
      for (const a of this.sketch.annotations) {
        const entities = this.sketch.entities.filter((e) => a.refs.includes(e.id));
        // Reference order matters for angular dimensions.
        const ordered = a.refs
          .map((id) => entities.find((e) => e.id === id))
          .filter((e): e is Entity => !!e);
        const group = dimensionGroup(
          a,
          ordered,
          (p) => this.screen(p),
          this.zoom,
          a.id === this.selectedAnnotation,
          (delta) => {
            if (!this.requireEditing()) return;
            a.placement.position = [
              a.placement.position[0] + delta[0],
              a.placement.position[1] + delta[1],
            ];
            a.placement.manual = true;
            this.touchAnnotation(a);
            checkAnnotationCollisions(this.sketch);
            this.selectedAnnotation = a.id;
            this.selected = '';
            this.render();
          },
          () => this.checkpoint(),
          this.theme,
          designations.get(a.id),
        );
        group.draggable(this.tool === 'select' && this.canEdit);
        this.drawing.add(group);
      }
      if (this.sketch.gdt?.length)
        this.drawing.add(
          engineeringSymbols(
            this.sketch,
            (p) => this.screen(p),
            this.theme.dimension,
            this.theme.background,
          ),
        );
    }
    if (this.start) {
      const p = this.screen(this.start);
      this.drawing.add(
        new Konva.Circle({
          x: p[0],
          y: p[1],
          radius: 4,
          fill: this.theme.selected,
          listening: false,
        }),
      );
    }
    this.drawing.batchDraw();
    this.renderInteraction();
  }
  private renderInteraction(preview = true) {
    const layer = this.interaction;
    if (!layer) return;
    layer.destroyChildren();
    const measurement = this.geometryMeasurement;
    if (measurement?.path.length) {
      const color =
        measurement.containment === 'violated' ? this.theme.warning : this.theme.dimension;
      layer.add(
        new Konva.Line({
          points: measurement.path.flatMap((p) => this.screen(p)),
          stroke: color,
          strokeWidth: 2,
          dash: [7, 4],
          listening: false,
        }),
      );
      for (const point of measurement.path) {
        const [x, y] = this.screen(point);
        layer.add(new Konva.Circle({ x, y, radius: 4, fill: color, listening: false }));
      }
    }
    if (preview && this.selectionWindow) {
      const [x0, y0] = this.screen(this.selectionWindow.start);
      const [x1, y1] = this.screen(this.selectionWindow.end);
      layer.add(
        new Konva.Rect({
          x: Math.min(x0, x1),
          y: Math.min(y0, y1),
          width: Math.abs(x1 - x0),
          height: Math.abs(y1 - y0),
          fill: this.theme.selected,
          opacity: 0.26,
          stroke: this.theme.selected,
          dash: x1 < x0 ? [6, 4] : [],
          strokeWidth: 2,
          listening: false,
        }),
      );
    }
    if (preview && this.trimPreview.length === 1) {
      const [x, y] = this.screen(this.trimPreview[0]);
      layer.add(
        new Konva.Circle({ x, y, radius: 4, fill: this.theme.dimension, listening: false }),
      );
    } else if (preview && this.trimPreview.length > 1) {
      layer.add(
        new Konva.Line({
          points: this.trimPreview.flatMap((p) => this.screen(p)),
          stroke: this.theme.warning,
          strokeWidth: 3,
          dash: [5, 3],
          listening: false,
        }),
      );
    }
    if (
      !preview ||
      ['select', 'pan', 'dimension', 'diameter', 'radius', 'angular'].includes(this.tool)
    ) {
      layer.batchDraw();
      return;
    }
    const previewStyle = {
      stroke: this.theme.selected,
      strokeWidth: 1.5,
      dash: [6, 4],
      listening: false,
    };
    const addCandidates = (items: Entity[]) => {
      for (const item of items) {
        if (geometryError(item)) continue;
        const [x, y] = this.screen(item.points[0]);
        layer.add(
          item.type === 'circle'
            ? new Konva.Circle({ ...previewStyle, x, y, radius: item.radius * this.zoom })
            : new Konva.Line({
                ...previewStyle,
                points: (item.type === 'arc' ? arcPreview(item) : item.points).flatMap((p) =>
                  this.screen(p),
                ),
                closed: item.closed,
              }),
        );
      }
    };
    if (this.tool === 'continueArc') {
      try {
        const arc = this.continuation(this.cursor);
        layer.add(
          new Konva.Line({
            ...previewStyle,
            points: arcPreview(arc).flatMap((p) => this.screen(p)),
          }),
        );
      } catch {
        // Collinear pointer positions have no valid tangent arc preview.
      }
    } else if (this.tool === 'polyline' && this.drawingPoints.length) {
      layer.add(
        new Konva.Line({
          ...previewStyle,
          points: [...this.drawingPoints, this.cursor].flatMap((p) => this.screen(p)),
        }),
      );
      for (const p of this.drawingPoints) {
        const [x, y] = this.screen(p);
        layer.add(
          new Konva.Circle({ x, y, radius: 3, fill: this.theme.selected, listening: false }),
        );
      }
    } else if (
      (this.tool === 'arc' || this.tool === 'threePointCircle') &&
      this.drawingPoints.length
    ) {
      layer.add(
        new Konva.Line({
          ...previewStyle,
          points: [...this.drawingPoints, this.cursor].flatMap((p) => this.screen(p)),
        }),
      );
      if (this.drawingPoints.length === 2) {
        try {
          if (this.tool === 'threePointCircle') {
            const circle = createArc('3-Point', [...this.drawingPoints, this.cursor]);
            const [x, y] = this.screen(circle.points[0]);
            layer.add(
              new Konva.Circle({ ...previewStyle, x, y, radius: circle.radius * this.zoom }),
            );
          } else {
            const arc = createArc(
              this.arcMethod,
              this.scalarArc ? this.drawingPoints : [...this.drawingPoints, this.cursor],
              this.arcScalar,
              this.arcClockwise,
            );
            layer.add(
              new Konva.Line({
                ...previewStyle,
                dash: [],
                points: arcPreview(arc).flatMap((p) => this.screen(p)),
              }),
            );
          }
        } catch {
          /* Incomplete/degenerate pointer positions have no arc preview. */
        }
      }
    } else if (this.sizedEdit || this.onePointTransform || (this.start && this.transformTool)) {
      try {
        addCandidates(
          this.sizedEdit
            ? this.sizedCandidates()
            : this.transformPreview(this.start ?? this.cursor, this.cursor),
        );
      } catch {
        // Invalid pointer coordinates or a parameter entry have no transform preview.
      }
    } else if (this.start) {
      const first = this.screen(this.start),
        last = this.screen(this.cursor);
      const style = {
        stroke: this.theme.selected,
        strokeWidth: 1.5,
        dash: [6, 4],
        listening: false,
      };
      if (this.tool === 'circle')
        layer.add(
          new Konva.Circle({
            ...style,
            x: first[0],
            y: first[1],
            radius: Math.hypot(last[0] - first[0], last[1] - first[1]),
          }),
        );
      else {
        const closed = ['rectangle', 'centerRectangle', 'polygon'].includes(this.tool);
        try {
          const points =
            this.tool === 'polygon'
              ? polygonPoints(this.start, this.cursor, this.polygonSides)
              : closed
                ? rectanglePoints(this.start, this.cursor, this.tool === 'centerRectangle')
                : [this.start, this.cursor];
          layer.add(
            new Konva.Line({ ...style, points: points.flatMap((p) => this.screen(p)), closed }),
          );
        } catch {
          // A degenerate pointer position has no closed profile preview.
        }
      }
    }
    if (this.snapCandidate) {
      const [x, y] = this.screen(this.snapCandidate.point);
      layer.add(
        new Konva.Rect({
          x: x - 5,
          y: y - 5,
          width: 10,
          height: 10,
          stroke: this.theme.selected,
          strokeWidth: 2,
          listening: false,
        }),
      );
      layer.add(
        new Konva.Text({
          x: x + 9,
          y: y + 9,
          text: this.snapCandidate.kind,
          fill: this.theme.selected,
          fontSize: 12,
          listening: false,
        }),
      );
    }
    layer.batchDraw();
  }
  private validAnnotationSettings(): boolean {
    const s = this.annotationStyle;
    const valid =
      [s.text_height, s.arrow_size, s.offset].every(
        (v) => Number.isFinite(v) && v > 0 && v <= 1e6,
      ) &&
      Number.isInteger(this.annotationPrecision) &&
      this.annotationPrecision >= 0 &&
      this.annotationPrecision <= 8 &&
      /^#[0-9a-fA-F]{6}$/.test(s.color);
    if (!valid) this.message = 'Use positive annotation sizes and precision from 0 to 8.';
    return valid;
  }
  autoDimensions(selectedOnly = false) {
    if (!this.requireEditing()) return;
    if (!this.validAnnotationSettings()) return;
    if (selectedOnly && !this.selectionIds.length) {
      this.message = 'Select geometry first (Shift-click for multiple entities).';
      return;
    }
    this.checkpoint();
    const count = autoDimension(
      this.sketch,
      selectedOnly ? this.selectionIds : undefined,
      this.annotationStyle,
      this.annotationPrecision,
    );
    this.message = `${count} dimensions added. Existing dimensions retained. Invalid/zero-size geometry is skipped. Label placement is approximate; inspect leader overlaps.${this.sketch.annotations.length >= 2000 ? ' Limit: 2,000 annotations.' : ''}`;
    this.modelChanged();
    if (this.stage) this.fit();
  }
  dimensionClick(id: string) {
    if (!this.requireEditing()) return;
    const e = this.sketch.entities.find((e) => e.id === id);
    if (!e) {
      this.message = 'Click supported geometry to dimension it.';
      return;
    }
    if (this.tool === 'angular') {
      if (e.type !== 'line') {
        this.message = 'Angular dimensions require two lines.';
        return;
      }
      if (!this.angularFirst) {
        this.angularFirst = id;
        this.message = 'First line selected. Click the second line.';
        return;
      }
      const refs = [this.angularFirst, id];
      this.angularFirst = '';
      this.addDimension('angular', refs);
      return;
    }
    if (this.tool === 'diameter' || this.tool === 'radius') {
      this.addDimension(this.tool, [id]);
      return;
    }
    if (e.type === 'polyline' && e.closed) {
      this.addDimension('horizontal', [id]);
      this.addDimension('vertical', [id]);
      return;
    }
    const type =
      e.type === 'circle'
        ? 'diameter'
        : e.type === 'arc'
          ? 'radius'
          : e.type === 'line'
            ? Math.abs(e.points[1][1] - e.points[0][1]) < 1e-8
              ? 'horizontal'
              : Math.abs(e.points[1][0] - e.points[0][0]) < 1e-8
                ? 'vertical'
                : 'aligned'
            : null;
    if (type) this.addDimension(type, [id]);
    else this.message = 'Choose a line, circle, arc or closed profile.';
  }
  addDimension(type: Annotation['type'], refs: string[]) {
    if (!this.requireEditing()) return;
    if (!this.validAnnotationSettings()) return;
    const existing = this.sketch.annotations.find(
      (a) => a.type === type && [...a.refs].sort().join('|') === [...refs].sort().join('|'),
    );
    if (existing) {
      this.selectedAnnotation = existing.id;
      this.selected = '';
      this.message = 'Existing dimension selected.';
      this.modelChanged();
      return;
    }
    if (this.sketch.annotations.length >= 2000) {
      this.message = 'Maximum 2,000 annotations reached.';
      return;
    }
    const a = makeAnnotation(type, refs, this.sketch, 'manual', this.annotationStyle);
    if (!a) {
      this.message = 'Cannot dimension incompatible, parallel, coincident or degenerate geometry.';
      return;
    }
    a.precision = this.annotationPrecision;
    placeAnnotation(a, this.sketch);
    this.checkpoint();
    this.sketch.annotations.push(a);
    this.selectedAnnotation = a.id;
    this.selected = '';
    this.selectionIds = [];
    this.message = 'Dimension created. Drag its label or edit placement in properties.';
    this.modelChanged();
  }
  touchAnnotation(a: Annotation) {
    a.revision++;
    a.updated_at = new Date().toISOString();
  }
  annotationProperty(field: string, raw: string) {
    if (!this.requireEditing()) return;
    const a = this.currentAnnotation;
    if (!a) return;
    const number = Number(raw);
    if (
      field !== 'text_override' &&
      field !== 'color' &&
      field !== 'show_units' &&
      (!Number.isFinite(number) || Math.abs(number) > 1e9)
    ) {
      this.message = 'Enter a finite annotation value.';
      return;
    }
    if (field === 'precision' && (!Number.isInteger(number) || number < 0 || number > 8)) return;
    if (['text_height', 'arrow_size', 'offset'].includes(field) && (number <= 0 || number > 1e6))
      return;
    if (['plus', 'minus'].includes(field) && number < 0) return;
    if (field === 'color' && !/^#[0-9a-fA-F]{6}$/.test(raw)) return;
    this.checkpoint();
    if (field === 'precision') a.precision = number;
    else if (field === 'x' || field === 'y') {
      a.placement.position[field === 'x' ? 0 : 1] = number;
      a.placement.manual = true;
    } else if (field === 'text_override') a.text_override = raw.trim() ? raw.slice(0, 200) : null;
    else if (field === 'plus' || field === 'minus') {
      a.tolerance = { ...(a.tolerance || { plus: 0, minus: 0 }), [field]: number };
    } else if (field === 'color') a.style.color = raw;
    else if (field === 'show_units') a.style.show_units = raw === 'true';
    else if (field === 'text_height' || field === 'arrow_size' || field === 'offset')
      a.style[field] = number;
    if (!a.placement.manual) placeAnnotation(a, this.sketch);
    this.touchAnnotation(a);
    this.modelChanged();
  }
  changeDimensionType(type: Annotation['type']) {
    if (!this.requireEditing()) return;
    const a = this.currentAnnotation;
    if (!a || !this.dimensionTypes.includes(type)) return;
    if (
      this.sketch.annotations.some(
        (b) =>
          b.id !== a.id &&
          b.type === type &&
          [...b.refs].sort().join('|') === [...a.refs].sort().join('|'),
      )
    ) {
      this.message = 'This dimension type already exists for the selected geometry.';
      return;
    }
    const replacement = makeAnnotation(type, a.refs, this.sketch, 'manual', a.style);
    if (!replacement) {
      this.message = 'This projection is degenerate for the selected geometry.';
      return;
    }
    this.checkpoint();
    a.type = type;
    this.touchAnnotation(a);
    this.modelChanged();
  }
  clearTolerance() {
    if (!this.requireEditing()) return;
    const a = this.currentAnnotation;
    if (!a) return;
    this.checkpoint();
    a.tolerance = null;
    this.touchAnnotation(a);
    this.modelChanged();
  }
  resetPlacement() {
    if (!this.requireEditing()) return;
    const a = this.currentAnnotation;
    if (!a || a.status !== 'valid') return;
    this.checkpoint();
    a.placement.manual = false;
    placeAnnotation(a, this.sketch);
    this.touchAnnotation(a);
    this.modelChanged();
  }
  importFile(event: Event) {
    if (this.busy) return;
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.dxf') || file.size > 5 * 1024 * 1024) {
      this.message = 'Choose a DXF file up to 5 MB.';
      input.value = '';
      return;
    }
    this.busy = true;
    this.http
      .post<Sketch>('/api/v1/drawings/import-dxf', file, {
        headers: { 'Content-Type': 'application/dxf' },
      })
      .pipe(
        trackLoading(
          this.loading,
          {
            scope: 'sketch',
            type: 'dxf-import',
            variant: 'sketch',
            message: 'Importing and validating DXF geometry…',
            blocking: true,
          },
          () => this.stopWaiting('Stopped waiting for DXF import. Your sketch is still open.'),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (sketch) => {
          const drawing = normalizeSketch({
            ...sketch,
            entities: sketch.entities.map((e) => ({ ...entity(e.type, e.points), ...e })),
          });
          this.openSketch(drawing, file.name.replace(/\.dxf$/i, ''));
          this.message = !sketch.entities.length
            ? sketch.warnings[0] || 'This DXF contains no editable geometry.'
            : sketch.units
              ? 'DXF imported. Review interchange warnings.'
              : 'Units are unspecified. Choose drawing units before exporting.';
        },
        error: (error) => {
          this.changeDetector.markForCheck();
          this.busy = false;
          this.message =
            error.status === 0
              ? 'Cannot reach the DXF service. Start or rebuild the backend and try again.'
              : error.status === 404
                ? 'DXF import endpoint is unavailable. Rebuild and restart the backend with the latest code.'
                : typeof error.error?.detail === 'string'
                  ? error.error.detail
                  : 'Import failed. Use a supported ASCII 2D DXF (maximum 5 MB).';
        },
      });
    input.value = '';
  }
  private openSketch(sketch: Sketch, name: string) {
    this.checkpoint();
    this.sketch = normalizeSketch(sketch);
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.extraLayers = [];
    this.selected = '';
    this.name = name;
    this.busy = false;
    this.setTool('select');
    this.modelChanged();
    this.fit();
  }
  exportNative() {
    if (this.busy) return;
    const sketch = this.snapshotGeometry();
    this.download(
      new Blob([JSON.stringify({ name: this.name, sketch }, null, 2)], {
        type: 'application/json',
      }),
      `${this.name}.t360.json`,
    );
    this.message = 'Native sketch exported.';
  }
  importNative(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.busy) return;
    if (file.size > 10 * 1024 * 1024) {
      this.message = 'Choose a native sketch up to 10 MB.';
      return;
    }
    this.busy = true;
    from(file.text())
      .pipe(
        map((content) => {
          const data = JSON.parse(content);
          if (!data?.sketch || !Array.isArray(data.sketch.entities))
            throw new Error('This file does not contain a native T360 sketch.');
          const sketch = normalizeSketch(data.sketch);
          removeOrphanAnnotations(sketch);
          pruneEngineeringAnnotations(sketch);
          syncAnnotations(sketch);
          return {
            sketch,
            name: typeof data.name === 'string' ? data.name.slice(0, 100) : 'Imported sketch',
          };
        }),
        switchMap(({ sketch, name }) =>
          this.http
            .post<Sketch>('/api/v1/drawings/validate-native', sketch)
            .pipe(map((validated) => ({ sketch: validated, name }))),
        ),
        trackLoading(
          this.loading,
          {
            scope: 'sketch',
            type: 'sketch-import',
            variant: 'sketch',
            message: 'Opening and validating the native sketch…',
            blocking: true,
          },
          () => this.stopWaiting('Stopped waiting for import. Your sketch is still open.'),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ sketch, name }) => {
          this.openSketch(sketch, name);
          this.message = 'Native sketch imported.';
        },
        error: (error) => {
          this.busy = false;
          this.message = cadError(
            error,
            'Could not open the native sketch. Check the file and the backend connection.',
          );
          this.changeDetector.markForCheck();
        },
      });
  }
  download(data: Blob, filename: string) {
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  exportDxf() {
    if (!this.sketch.units || this.busy) return;
    this.synchronizeAnnotations();
    if (this.sketch.annotations.some((a) => a.status !== 'valid')) {
      this.message = 'Resolve or delete orphan/invalid annotations before DXF export.';
      return;
    }
    this.busy = true;
    this.http
      .post('/api/v1/drawings/export-dxf', this.sketch, { responseType: 'blob' })
      .pipe(
        trackLoading(this.loading, {
          scope: 'sketch-export',
          type: 'dxf-export',
          variant: 'inline',
          message: 'Exporting DXF…',
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (blob) => {
          this.changeDetector.markForCheck();
          this.download(blob, `${this.name}.dxf`);
          this.busy = false;
          this.message =
            this.constraints.length || this.sketch.gdt?.length
              ? 'DXF exported. Keep the native sketch for driving constraints and GD&T records.'
              : 'DXF exported. Only supported sketch geometry is included.';
        },
        error: () => {
          this.changeDetector.markForCheck();
          this.busy = false;
          this.message = 'Export failed. Check geometry values and the backend connection.';
        },
      });
  }
  analyzeTolerances() {
    if (this.busy) return;
    this.synchronizeAnnotations();
    this.cad.capture(this.sketch, this.name);
    this.busy = true;
    this.cad
      .extract(this.sketch)
      .pipe(
        trackLoading(this.loading, {
          scope: 'sketch',
          type: 'geometry-extraction',
          variant: 'sketch',
          message: 'Reading geometry and dimensions for tolerance analysis…',
          blocking: true,
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (extraction) => {
          if (this.scope !== this.storage.scope()) return;
          this.cad.merge(extraction);
          this.busy = false;
          this.analyze.emit();
          this.changeDetector.markForCheck();
        },
        error: () => {
          this.busy = false;
          this.message =
            'Drawing validation failed. Check geometry and annotation references, and the backend connection.';
          this.changeDetector.markForCheck();
        },
      });
  }
  private stopWaiting(message: string) {
    this.busy = false;
    this.message = message;
    this.changeDetector.markForCheck();
  }
  async save() {
    this.synchronizeAnnotations();
    if (this.scope.accountId) {
      if (this.projects.saving()) return;
      this.cad.capture(this.sketch, this.name);
      if (!this.projects.active()) {
        this.message = 'Create a project to save this drawing. Your draft is available in this tab.';
        return;
      }
      const snapshot = JSON.stringify({ name: this.name, sketch: this.sketch });
      try {
        await this.loading.run(
          {
            scope: 'sketch-save',
            type: 'project-save',
            variant: 'inline',
            message: 'Saving the drawing…',
          },
          () => this.projects.save(),
        );
        this.savedSnapshot = snapshot;
        this.saveStatus = snapshot === JSON.stringify({ name: this.name, sketch: this.sketch }) ? 'Saved to project' : 'Unsaved changes';
        this.message = 'Drawing saved to project.';
      } catch (error) {
        this.message = errorMessage(error, 'Could not save the drawing to the project.');
      }
      this.changeDetector.markForCheck();
      return;
    }
    try {
      this.storage.write('t360-sketch', { name: this.name, sketch: this.sketch });
      this.savedSnapshot = JSON.stringify({ name: this.name, sketch: this.sketch });
      this.saveStatus = 'Saved in this browser';
      this.message = 'Sketch saved in this browser.';
    } catch {
      this.saveStatus = 'Storage unavailable';
      this.message = 'Browser storage is unavailable or full.';
    }
  }
  restore() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    try {
      const saved = this.projects.active()?.project_data;
      const data = this.scope.accountId
        ? saved?.sketch && { name: saved.drawing_name, sketch: saved.sketch }
        : this.storage.read<{ name: string; sketch: Sketch }>('t360-sketch');
      if (!data) {
        this.message = this.scope.accountId ? 'No saved project drawing found.' : 'No browser save found.';
        return;
      }
      if (data.sketch.schema_version !== 1 || !Array.isArray(data.sketch.entities)) throw Error();
      const restored = normalizeSketch(structuredClone(data.sketch));
      this.checkpoint();
      this.sketch = restored;
      this.selectedAnnotation = '';
      this.selectionIds = [];
      this.extraLayers = [];
      this.name = data.name;
      this.selected = '';
      this.setTool('select');
      this.modelChanged();
      this.fit();
      this.savedSnapshot = JSON.stringify({ name: this.name, sketch: this.sketch });
      this.saveStatus = this.scope.accountId ? 'Restored from project' : 'Saved in this browser';
      this.message = 'Saved sketch restored.';
    } catch {
      this.message = 'Saved sketch could not be restored.';
    }
  }
  @HostListener('window:beforeunload') persistWorkingDrawing() {
    if (this.scope === this.storage.scope()) this.snapshotGeometry();
  }
  @HostListener('window:keydown', ['$event']) key(event: KeyboardEvent) {
    if (event.key === 'Escape' && this.selectionWindow) {
      this.selectionWindow = null;
      this.renderInteraction();
      return;
    }
    if (event.key === 'Escape' && this.tool !== 'select') {
      event.preventDefault();
      this.setTool('select');
      return;
    }
    if (
      (event.target as HTMLElement)?.closest?.(
        'input,select,textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
      )
    )
      return;
    if (this.busy) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'a') {
      event.preventDefault();
      this.selectAll();
      return;
    }
    if (
      event.key === 'Backspace' &&
      (this.transformTool ||
        [
          'line',
          'rectangle',
          'centerRectangle',
          'polygon',
          'circle',
          'threePointCircle',
          'measure',
          'arc',
        ].includes(this.tool))
    ) {
      event.preventDefault();
      this.undoVertex();
      this.render();
      return;
    }
    if (
      event.key === 'Enter' &&
      this.tool === 'arc' &&
      this.scalarArc &&
      this.drawingPoints.length === 2
    ) {
      event.preventDefault();
      this.finishArc();
      return;
    }
    if (this.tool === 'polyline' && !event.ctrlKey && !event.metaKey) {
      if (['Enter', 'Backspace', 'c', 'C'].includes(event.key)) {
        event.preventDefault();
        if (event.key === 'Enter') this.finishPolyline();
        else if (event.key === 'Backspace') this.undoVertex();
        else this.finishPolyline(true);
        return;
      }
    }
    if (event.key === 'Escape') this.setTool('select');
    if (event.key === 'Delete') this.remove();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault();
      event.shiftKey || key === 'y' ? this.redo() : this.undo();
    }
  }
}
