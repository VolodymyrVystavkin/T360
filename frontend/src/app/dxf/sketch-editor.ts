import {
  AfterViewInit,
  ChangeDetectorRef,
  DestroyRef,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  TemplateRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom, from, map, NEVER, of, switchMap, takeUntil, type Observable } from 'rxjs';
import { UiIcon } from '../ui/icon';
import { UiState } from '../ui/state';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { CadDraftService } from '../cad-draft.service';
import type { CadDocumentVersion } from '../cad-document/store';
import { isWorkPlane } from '../cad-document/work-plane';
import { dxfImportMessage, dxfImportName, localDxfExport, placeLocalDxf } from './dxf-exchange';
import { activeFeatures, singleSketchDrawing, untitledDrawing } from '../cad-document/release-one';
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
} from './annotations';
import {
  entitiesInWindow,
  findSnap,
  orthogonalPoint,
  radialBoundsPoints,
  SnapCandidate,
  snapPriority,
} from './snapping';
import {
  arcMethods,
  ArcMethod,
  createArc,
  continueArc,
  continuationFrame,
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
import { finishIssues, isSketchTool, isViewTool, SketchTool } from './sketch-workspace';
import { RibbonAction, RibbonState, SketchRibbon } from './sketch-ribbon';
import { SketchTransactions } from './sketch-transactions';
import type { SketchPointer, SketchViewport } from '../solid/viewport-controls';
import { SketchFileStorage } from './sketch-file-storage';
import type { SketchEditCandidate } from './sketch-edit-session';
export type { Entity } from './model';

@Component({
  selector: 't360-sketch-editor',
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
  providers: [SketchTransactions, SketchFileStorage],
  templateUrl: './sketch-editor.html',
  styleUrl: './sketch-editor.scss',
})
export class SketchEditor implements AfterViewInit, OnDestroy {
  private detachViewport?: () => void;
  cad = inject(CadDraftService);
  private readonly transactions = inject(SketchTransactions);
  private readonly editSession = this.transactions.session;
  private readonly sessionEnded = this.editSession?.ended ?? NEVER;
  private readonly scope = this.transactions.scope;
  private readonly files = inject(SketchFileStorage);
  private destroyRef = inject(DestroyRef);
  readonly active = input(true);
  readonly viewport = input<SketchViewport | null>(null);
  readonly validatePartEdit = input<(candidate: SketchEditCandidate) => Observable<(() => void) | undefined>>();
  readonly browserPanel = viewChild.required<TemplateRef<unknown>>('drawingPanel');
  readonly inspectorPanel = viewChild.required<TemplateRef<unknown>>('propertiesPanel');
  readonly viewportHud = viewChild.required<TemplateRef<unknown>>('viewportHud');
  readonly statusBar = viewChild.required<TemplateRef<unknown>>('statusBar');
  private readonly dxfInput = viewChild.required<ElementRef<HTMLInputElement>>('dxfInput');
  analyze = output<void>();
  readonly sketchFinished = output<void>();
  readonly sketchCanceled = output<void>();
  readonly sketchSaved = output<void>();
  private http = inject(HttpClient);
  private changeDetector = inject(ChangeDetectorRef);
  private readonly loading = inject(LoadingService);
  readonly drawingLoading = this.loading.visible('sketch');
  readonly drawingPending = this.loading.pending('sketch');
  readonly exporting = this.loading.visible('sketch-export');
  private selectionWindow: { start: Point; end: Point } | null = null;
  private skipClick = false;
  private trimPreview: Point[] = [];
  get sketch(): Sketch {
    return this.transactions.working().sketch;
  }
  get name() {
    return this.transactions.working().name;
  }
  set name(name: string) {
    this.transactions.rename(name);
  }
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
  private geometrySelection: readonly string[] = Object.freeze([]);
  get selectionIds() {
    return this.geometrySelection;
  }
  set selectionIds(ids: readonly string[]) {
    if (Array.isArray(ids)) {
      this.geometrySelection = Object.freeze(ids.filter((id) => typeof id === 'string'));
    }
  }
  settingsOpen = false;
  explorerLimit = 100;
  private readonly leftPanel = signal(true);
  private readonly rightPanel = signal(true);
  get leftPanelOpen() { return this.leftPanel(); }
  set leftPanelOpen(open: boolean) { this.leftPanel.set(open); }
  get rightPanelOpen() { return this.rightPanel(); }
  set rightPanelOpen(open: boolean) { this.rightPanel.set(open); }
  get saveStatus() {
    return this.editSession?.hasChanges ? 'Uncommitted changes' : 'Working document';
  }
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
  snapshotGeometry = () => this.sketch;
  studySnapshot = () => this.editSession?.committedSketch() ?? this.sketch;
  highlightGeometry(ids: readonly string[]) {
    if (!Array.isArray(ids)) return;
    this.selectionIds = ids;
    this.selected = this.selectionIds[0] ?? '';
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
    if (!this.transactions.geometry({ replace: [{ ...item, feature_role: role }] })) return;
    this.modelChanged();
  }
  geometryIsConstrained(id: string) {
    return this.constraints.some((c) => c.refs.some((ref) => ref.entity_id === id));
  }
  solveConstraints(request: ConstraintAction) {
    if (this.busy || (!request.check && !this.requireEditing())) return;
    const version = this.transactions.version();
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
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.busy = false;
          if (!this.transactions.isCurrent(version)) return;
          if (!check && result.status !== 'conflicting' && result.status !== 'unsatisfiable') {
            if (!this.transactions.applySolve(result, version)) return;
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
    this.viewport()?.zoomBy(factor);
  }
  annotationStyle = defaultStyle();
  annotationPrecision = 2;
  annotationText = annotationText;
  tool: SketchTool = 'select';
  get canEdit() {
    return !this.busy && !this.finished;
  }
  get canUndo() {
    return !this.busy && this.transactions.canUndo;
  }
  get canRedo() {
    return !this.busy && this.transactions.canRedo;
  }
  get finished() {
    return this.transactions.finished();
  }
  finishErrors: string[] = [];
  publishError = '';
  get canAssignUnits() {
    return this.canEdit && (!this.editSession?.current()?.sketchId || !this.sketch.units);
  }
  private get canImportDxf() {
    const draft = this.editSession?.current();
    return !draft?.sketchId || (this.editSession!.hasCurrentBase() && !draft.base.document?.sketches
      .some(({ sketch }) => sketch.drawing_id === draft.sketchId) && !this.sketch.entities.length);
  }
  get ribbonState(): RibbonState {
    return {
      tool: this.tool,
      busy: this.busy,
      saving: this.files.projectSaving(),
      canEdit: this.canEdit,
      finished: this.finished,
      selectedCount: this.selectedCount,
      selectedGeometry: this.selectionIds.length,
      construction: this.construction,
      grid: this.grid(),
      dimensionsVisible: !this.hidden.has(ANNOTATION_LAYER),
      annotationSettings: this.settingsOpen,
      browserOpen: this.leftPanelOpen,
      propertiesOpen: this.rightPanelOpen,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      hasUnits: !!this.sketch.units,
      importInEditor: this.canImportDxf,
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
      case 'cancel':
        this.cancelSketch();
        break;
      case 'save':
        this.save();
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
      case 'autoDimensions':
        this.autoDimensions();
        break;
      case 'dimensionSelected':
        this.autoDimensions(true);
        break;
      case 'annotationSettings':
        this.settingsOpen = !this.settingsOpen;
        if (this.settingsOpen) this.rightPanelOpen = true;
        break;
      case 'construction':
        this.construction = !this.construction;
        break;
      case 'grid':
        this.grid.update((visible) => !visible);
        this.render();
        break;
      case 'browser':
        this.leftPanelOpen = !this.leftPanelOpen;
        break;
      case 'inspector':
        this.rightPanelOpen = !this.rightPanelOpen;
        break;
      case 'undo':
        this.undo();
        break;
      case 'redo':
        this.redo();
        break;
      case 'restore':
        this.restore();
        break;
      case 'importDxf':
        this.dxfInput().nativeElement.click();
        break;
      case 'exportDxf':
        this.exportDxf();
        break;
      case 'analyze':
        this.analyzeTolerances();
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
  message = 'Choose a tool. Click two points to draw or measure.';
  busy = false;
  snap = true;
  gridSnap = true;
  orthogonal = false;
  snapTolerance = 8;
  snapCandidate: SnapCandidate | null = null;
  readonly grid = signal(true);
  activeLayer = 'Geometry';
  newLayer = '';
  extraLayers: string[] = [];
  start: Point | null = null;
  cursor: Point = [0, 0];
  get zoom() { return this.viewport()?.pixelsPerUnit ?? 1; }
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
  activateSketchSession() {
    this.busy = false;
    this.publishError = '';
    this.selected = this.selectedAnnotation = '';
    this.selectionIds = [];
    this.extraLayers = [];
    this.activeLayer = 'Geometry';
    this.newLayer = this.coordinateInput = '';
    this.cursor = [0, 0];
    this.skipClick = false;
    this.setTool('select');
    if (this.sketch.import_report) this.message = dxfImportMessage(this.sketch);
    this.modelChanged();
    this.resumeDrawing();
    this.render();
  }

  resumeDrawing() {
    const highlight = this.cad.highlight();
    const source = this.editSession?.committedSketch() ?? this.sketch;
    if (highlight && highlight.sketchId === source.drawing_id && highlight.revision === source.revision) {
      this.rightPanelOpen = true;
      this.selectionIds = highlight.ids;
      this.selected = this.selectionIds[0] ?? '';
      this.selectedAnnotation = highlight.annotation || '';
      this.geometryMeasurement = highlight.measurement ?? null;
      const layers = [
        ...this.sketch.entities.filter((e) => this.selectionIds.includes(e.id)).map((e) => e.layer),
        ANNOTATION_LAYER,
      ];
      if (!highlight.measurement && !this.editSession) {
        this.transactions.edit((draft) => {
          draft.hidden_layers = draft.hidden_layers.filter((layer) => !layers.includes(layer));
        }, this.transactions.version(), false);
      }
      this.cad.highlight.set(null);
    }
  }
  ngAfterViewInit() {
    const viewport = this.viewport();
    if (!viewport) return;
    this.detachViewport = viewport.attachSketch({
      click: (pointer) => {
        this.click(pointer);
        this.changeDetector.markForCheck();
      },
      contextMenu: (event) => {
        this.openPolylineMenu(event);
        this.changeDetector.markForCheck();
      },
      pointerDown: (pointer) => this.beginSelection(pointer),
      pointerMove: (pointer) => this.movePointer(pointer),
      pointerUp: (pointer) => this.finishSelection(pointer),
      pointerLeave: () => {
        this.snapCandidate = null;
        this.selectionWindow = null;
        this.trimPreview = [];
        this.renderInteraction(false);
      },
    });
    viewport.setSketchTool(this.tool);
    this.render();
  }

  ngOnDestroy() {
    this.detachViewport?.();
  }

  private beginSelection(pointer: SketchPointer) {
    this.skipClick = false;
    if (this.tool !== 'select' || this.busy || pointer.button !== 0 || !pointer.background) return;
    const point = this.world(pointer.point, false);
    if (!point) return;
    this.selectionWindow = { start: point, end: point };
  }

  private movePointer(pointer: SketchPointer) {
    const sketchPoint = this.world(pointer.point, !this.lineEdit && this.tool !== 'select');
    if (!sketchPoint) return;
    this.cursor = sketchPoint;
    if (this.selectionWindow) this.selectionWindow.end = sketchPoint;
    if (this.lineEdit)
      this.trimPreview = this.lineEditAt(pointer.entityId ?? '', sketchPoint)?.preview ?? [];
    this.renderInteraction();
    this.changeDetector.markForCheck();
  }

  private finishSelection(pointer: SketchPointer) {
    const window = this.selectionWindow;
    this.selectionWindow = null;
    if (!window || this.tool !== 'select' || this.busy) return;
    const finish = this.world(pointer.point, false);
    if (!finish) return;
    if (Math.hypot(finish[0] - window.start[0], finish[1] - window.start[1]) * this.zoom < 5)
      return;
    const hidden = this.hidden;
    const hit = entitiesInWindow(
      this.sketch.entities.filter((e) => !hidden.has(e.layer)),
      window.start,
      finish,
      finish[0] < window.start[0],
    );
    this.selectionIds = pointer.shiftKey ? [...new Set([...this.selectionIds, ...hit])] : hit;
    this.selectedAnnotation = '';
    this.selected = this.selectionIds.at(-1) || '';
    this.skipClick = true;
    this.render();
  }

  async finishSketch() {
    if (!this.validateSketch('finishing')) return;
    const plane = this.sketch.plane;
    if (this.editSession?.current()?.sketchId) {
      if (!(await this.publishSketch(true))) return;
    } else {
      if (!this.finished && !this.transactions.edit((draft) => { draft.edit_state = 'finished'; })) return;
      if (this.editSession && !this.editSession.commit()) return;
    }
    this.setTool('select');
    this.modelChanged();
    this.message = `Sketch finished on ${plane}. Select Edit Sketch to change geometry.`;
    this.sketchFinished.emit();
  }

  cancelSketch() {
    if (!this.editSession?.current()) return;
    this.editSession.cancel();
    this.busy = false;
    this.sketchCanceled.emit();
  }

  private validateSketch(action: 'finishing' | 'saving') {
    if (this.busy) return false;
    this.publishError = '';
    if (this.start || this.drawingPoints.length || this.angularFirst) {
      this.message = `Finish or cancel the current drawing operation before ${action} the sketch.`;
      return false;
    }
    this.finishErrors = finishIssues(this.sketch);
    if (!this.finishErrors.length) return true;
    this.message = `Resolve invalid geometry and dimension references before ${action}.`;
    this.changeDetector.markForCheck();
    return false;
  }

  private async publishSketch(finish: boolean) {
    const session = this.editSession!;
    const current = session.current();
    const stale = 'The CAD document changed during editing. Cancel Sketch and reopen it to continue.';
    const changed = 'The sketch or CAD document changed during validation. Review the current edit before retrying.';
    let candidate: SketchEditCandidate | null = null;
    try {
      const proposed = session.prepare(finish);
      if (!proposed) throw new Error(stale);
      candidate = proposed;
      this.busy = true;
      const check = this.constraints.length
        ? this.http.post<ConstraintResult>('/api/v1/sketches/solve', {
            sketch: this.sketch, constraints: this.constraints,
          }).pipe(map((result) => {
            if (['conflicting', 'unsatisfiable'].includes(result.status) || result.changed_entities.length) {
              throw new Error('Resolve and solve the driving constraints before committing this sketch.');
            }
          }))
        : of(undefined);
      const display = await firstValueFrom(check.pipe(
        switchMap(() => {
          if (!proposed.isCurrent()) throw new Error(changed);
          return this.validatePartEdit()?.(proposed) ?? of(undefined);
        }),
        trackLoading(this.loading, {
          scope: 'sketch', type: 'sketch-commit', variant: 'sketch',
          message: 'Validating the sketch and its dependent features…', blocking: false,
        }),
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroyRef),
      ));
      if (!proposed.commit()) throw new Error(changed);
      display?.();
      return true;
    } catch (error) {
      if (!this.destroyRef.destroyed && current === session.current()) {
        this.publishError = candidate && !candidate.isCurrent() ? changed :
          cadError(error as Parameters<typeof cadError>[0],
            error instanceof Error ? error.message : 'Could not commit this sketch. Review its geometry and try again.');
      }
      return false;
    } finally {
      if (!this.destroyRef.destroyed && (!session.current() || current === session.current())) {
        this.busy = false;
        this.changeDetector.markForCheck();
      }
    }
  }

  renameDrawing(name: string) {
    this.name = name;
    this.render();
  }
  editSketch() {
    if (this.busy || !this.finished) return;
    if (!this.transactions.edit((draft) => { draft.edit_state = 'editing'; })) return;
    this.finishErrors = [];
    this.setTool('select');
    this.modelChanged();
    this.message = `Editing sketch on ${this.sketch.plane}.`;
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
    this.viewport()?.setSketchTool(tool);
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
  world(point: Point, applySnap = true): Point | null {
    const viewport = this.viewport();
    if (!viewport) return null;
    let value = viewport.screenToPlane(point);
    if (!value) return null;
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
            viewport.gridStep,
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
  click(pointer: SketchPointer) {
    if (pointer.button && pointer.button !== 0) return;
    if (this.busy || this.tool === 'pan') return;
    if (this.sizedEdit) return;
    if (this.skipClick) {
      this.skipClick = false;
      return;
    }
    this.contextMenu = null;
    const geometryId = pointer.entityId ?? '';
    if (this.lineEdit) {
      const point = this.world(pointer.point, false);
      if (point) this.applyLineEdit(geometryId, point);
      return;
    }
    if (['dimension', 'diameter', 'radius', 'angular'].includes(this.tool)) {
      this.dimensionClick(geometryId);
      return;
    }
    if (this.tool === 'select') {
      this.selectedAnnotation = pointer.annotationId ?? '';
      this.selected = geometryId;
      if (geometryId && pointer.shiftKey) {
        this.selectionIds = this.selectionIds.includes(geometryId)
          ? this.selectionIds.filter((id) => id !== geometryId)
          : [...this.selectionIds, geometryId];
        this.selected = this.selectionIds.at(-1) || '';
      } else this.selectionIds = geometryId ? [geometryId] : [];
      this.render();
      return;
    }
    const point = this.world(pointer.point);
    if (!point) return;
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
    if (copiesGeometry(this.tool)) {
      const copies = entities.map((item) => this.copyGeometry(item));
      if (!this.transactions.geometry({ add: copies })) return;
      this.selectionIds = copies.map((item) => item.id);
    } else {
      if (!this.transactions.geometry({ replace: entities })) return;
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
    const [first, second] = fragments;
    if (!this.transactions.geometry({
      replace: [{ ...target, points: first }],
      add: second ? [this.copyGeometry({ ...target, points: second })] : [],
    })) return;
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
    const added = this.copyGeometry(candidates.pop()!);
    if (!this.transactions.geometry({ replace: candidates, add: [added] })) return;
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
    item.layer = this.activeLayer === ANNOTATION_LAYER ? 'Geometry' : this.activeLayer;
    item.revision = 1;
    item.construction = this.construction;
    if (item.type === 'polyline') item.segments = polylineSegments(item.points, item.closed);
    if (!this.transactions.geometry({ add: [item], layer: item.layer })) return false;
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
    if (!this.transactions.geometry({
      replace: [{ ...item, points, segments: polylineSegments(points, item.closed) }],
    })) return;
    this.modelChanged();
  }
  undo() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    if (!this.transactions.undo()) return;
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
    if (!this.transactions.redo()) return;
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
      if (!this.transactions.edit((draft) => {
        draft.annotations = draft.annotations.filter((a) => a.id !== this.selectedAnnotation);
      })) return;
      this.selectedAnnotation = '';
      this.modelChanged();
      return;
    }
    const ids = new Set([...this.selectionIds, this.selected]);
    if (!this.sketch.entities.some((e) => ids.has(e.id))) return;
    if (!this.transactions.geometry({ remove: ids })) return;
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
    const current = this.current;
    if (!current || this.busy || !!current.construction === value) return;
    if (!this.transactions.geometry({ replace: [{ ...current, construction: value }] })) return;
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
    if (candidate.type === 'polyline')
      candidate.segments = polylineSegments(candidate.points, candidate.closed);
    if (!this.transactions.geometry({ replace: [candidate] })) return;
    this.modelChanged();
  }
  toggleLayer(layer: string) {
    if (!this.transactions.edit((draft) => {
      draft.hidden_layers = draft.hidden_layers.includes(layer)
        ? draft.hidden_layers.filter((l) => l !== layer)
        : [...draft.hidden_layers, layer];
    })) return;
    this.modelChanged();
  }
  addLayer() {
    if (!this.requireEditing()) return;
    if (!/^[\w .-]{1,100}$/.test(this.newLayer)) {
      this.message = 'Layer names use letters, numbers, spaces, dots, dashes or underscores.';
      return;
    }
    const layers = [...new Set([...this.layers, this.newLayer])];
    if (!this.transactions.edit((draft) => { draft.layers = layers; })) return;
    this.activeLayer = this.newLayer === ANNOTATION_LAYER ? 'Geometry' : this.newLayer;
    this.newLayer = '';
    this.modelChanged();
  }
  changeUnits(value: string) {
    if (!this.canAssignUnits || !this.requireEditing()) return;
    if (!this.transactions.edit((draft) => { draft.units = value || null; })) return;
    this.message = 'Units reassigned; coordinate values are unchanged (physical size may change).';
    this.modelChanged();
  }
  fresh() {
    if (this.busy) return;
    const opened = this.transactions.drawing()
      ? this.transactions.replace({ name: untitledDrawing, sketch: emptySketch(this.sketch.plane) })
      : this.transactions.createSketch(untitledDrawing);
    if (!opened) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.extraLayers = [];
    this.activeLayer = 'Geometry';
    this.selected = '';
    this.setTool('select');
    this.modelChanged();
  }
  demo() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    const border = entity('polyline', [
      [0, 0],
      [120, 0],
      [120, 80],
      [0, 80],
    ]);
    border.closed = true;
    const sketch = normalizeSketch({
      plane: this.sketch.plane,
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
    if (!this.openSketch(sketch, 'Mounting plate', this.transactions.version())) return;
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.setTool('select');
    this.modelChanged();
    this.fit();
  }
  fit() {
    const viewport = this.viewport();
    if (!viewport) return;
    const sketch = this.sketch;
    const minimum: Point = [Infinity, Infinity];
    const maximum: Point = [-Infinity, -Infinity];
    const add = (x: number, y: number) => {
      minimum[0] = Math.min(minimum[0], x);
      minimum[1] = Math.min(minimum[1], y);
      maximum[0] = Math.max(maximum[0], x);
      maximum[1] = Math.max(maximum[1], y);
    };
    for (const item of sketch.entities) {
      const points = item.type === 'circle' || item.type === 'arc' ? radialBoundsPoints(item) : item.points;
      for (const [x, y] of points) add(x, y);
    }
    for (const annotation of sketch.annotations) {
      const [left, top, right, bottom] = textBounds(annotation);
      add(left, top);
      add(right, bottom);
    }
    viewport.fitSketch(Number.isFinite(minimum[0]) ? { minimum, maximum } : undefined, sketch.units);
  }

  private modelChanged() {
    this.geometryVersion++;
    this.geometryMeasurement = null;
    this.geometryStudyOpen = false;
    this.constraintResult = null;
    if (this.selectedAnnotation && !this.currentAnnotation) this.selectedAnnotation = '';
    this.finishErrors = [];
    this.render();
  }
  render() {
    this.changeDetector.markForCheck();
    const viewport = this.viewport();
    if (!viewport || !this.active()) return;
    const version = this.transactions.version();
    viewport.drawActiveSketch({
      sketch: this.sketch,
      selected: this.selected,
      selectionIds: this.selectionIds,
      selectedAnnotation: this.selectedAnnotation,
      highlightedIds: this.geometryMeasurement?.entity_ids ?? this.selectionIds,
      start: this.start,
      moveAnnotation: this.canEdit ? (id, delta) => this.moveAnnotation(id, delta, version) : undefined,
    });
    this.renderInteraction();
  }

  private moveAnnotation(id: string, delta: Point, version: CadDocumentVersion) {
    if (!this.active() || !this.requireEditing()) return;
    if (!this.transactions.annotation(id, (annotation) => {
      const [x, y] = annotation.placement.position;
      annotation.placement.position = [x + delta[0], y + delta[1]];
      annotation.placement.manual = true;
    }, version)) return;
    this.selectedAnnotation = id;
    this.selected = '';
    this.modelChanged();
  }

  private renderInteraction(preview = true) {
    const viewport = this.viewport();
    if (!viewport || !this.active()) return;
    const drawing = preview &&
      !['select', 'pan', 'dimension', 'diameter', 'radius', 'angular'].includes(this.tool);
    const modifying = this.sizedEdit || this.onePointTransform || (this.start && this.transformTool);
    viewport.drawSketchPreview({
      measurement: this.geometryMeasurement,
      selectionWindow: preview ? this.selectionWindow : null,
      trimPreview: preview ? this.trimPreview : undefined,
      snap: this.snapCandidate,
      draft: drawing ? {
        tool: this.tool,
        cursor: this.cursor,
        start: this.start,
        points: this.drawingPoints,
        polygonSides: this.polygonSides,
        arcMethod: this.arcMethod,
        scalarArc: this.scalarArc,
        arcScalar: this.arcScalar,
        arcClockwise: this.arcClockwise,
        continuation: () => this.continuation(this.cursor),
        modification: modifying
          ? () => this.sizedEdit
            ? this.sizedCandidates()
            : this.transformPreview(this.start ?? this.cursor, this.cursor)
          : undefined,
      } : undefined,
    });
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
    let count = 0;
    if (!this.transactions.edit((draft) => {
      count = autoDimension(
        draft,
        selectedOnly ? this.selectionIds : undefined,
        this.annotationStyle,
        this.annotationPrecision,
      );
    })) return;
    this.message = `${count} dimensions added. Existing dimensions retained. Invalid/zero-size geometry is skipped. Label placement is approximate; inspect leader overlaps.${this.sketch.annotations.length >= 2000 ? ' Limit: 2,000 annotations.' : ''}`;
    this.modelChanged();
    this.fit();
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
    if (!this.transactions.edit((draft) => { draft.annotations.push(a); })) return;
    this.selectedAnnotation = a.id;
    this.selected = '';
    this.selectionIds = [];
    this.message = 'Dimension created. Drag its label or edit placement in properties.';
    this.modelChanged();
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
    if (!this.transactions.annotation(a.id, (annotation, draft) => {
      if (field === 'precision') annotation.precision = number;
      else if (field === 'x' || field === 'y') {
        annotation.placement.position[field === 'x' ? 0 : 1] = number;
        annotation.placement.manual = true;
      } else if (field === 'text_override') annotation.text_override = raw.trim() ? raw.slice(0, 200) : null;
      else if (field === 'plus' || field === 'minus') {
        annotation.tolerance = { ...(annotation.tolerance || { plus: 0, minus: 0 }), [field]: number };
      } else if (field === 'color') annotation.style.color = raw;
      else if (field === 'show_units') annotation.style.show_units = raw === 'true';
      else if (field === 'text_height' || field === 'arrow_size' || field === 'offset')
        annotation.style[field] = number;
      if (!annotation.placement.manual) placeAnnotation(annotation, draft);
    })) return;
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
    if (!this.transactions.annotation(a.id, (annotation) => {
      annotation.type = type;
    })) return;
    this.modelChanged();
  }
  clearTolerance() {
    if (!this.requireEditing()) return;
    const a = this.currentAnnotation;
    if (!a) return;
    if (!this.transactions.annotation(a.id, (annotation) => {
      annotation.tolerance = null;
    })) return;
    this.modelChanged();
  }
  resetPlacement() {
    if (!this.requireEditing()) return;
    const a = this.currentAnnotation;
    if (!a || a.status !== 'valid') return;
    if (!this.transactions.annotation(a.id, (annotation, draft) => {
      annotation.placement.manual = false;
      placeAnnotation(annotation, draft);
    })) return;
    this.modelChanged();
  }
  importFile(event: Event) {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = '';
    if (!file || this.busy || !this.canImportDxf) return;
    if (!file.name.toLowerCase().endsWith('.dxf') || file.size > 5 * 1024 * 1024) {
      this.message = 'Choose a DXF file up to 5 MB.';
      return;
    }
    const version = this.transactions.version();
    const current = () => this.transactions.isCurrent(version) &&
      (!this.editSession || this.editSession.hasCurrentBase());
    const plane = this.sketch.plane;
    const partUnits = this.editSession?.current()?.base.document?.units;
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
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (sketch) => {
          this.busy = false;
          this.changeDetector.markForCheck();
          if (!current()) return;
          try {
            const drawing = placeLocalDxf(sketch, plane, partUnits);
            if (this.openSketch(drawing, dxfImportName(file), version)) this.message = dxfImportMessage(drawing);
          } catch (error) {
            this.message = error instanceof Error ? error.message : 'Could not place the DXF drawing.';
          }
        },
        error: (error) => {
          this.changeDetector.markForCheck();
          this.busy = false;
          if (!current()) return;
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
  }
  private openSketch(sketch: Sketch, name: string, version: CadDocumentVersion): boolean {
    this.busy = false;
    if (!this.transactions.isCurrent(version)) return false;
    if (sketch.plane !== this.sketch.plane) {
      this.message = `The file uses ${sketch.plane}. Start a sketch on that plane to import it.`;
      return false;
    }
    const session = this.editSession?.current();
    if (session?.sketchId) {
      if (session.base.document?.sketches.some(({ sketch }) => sketch.drawing_id === session.sketchId)) {
        this.message = 'Finish or cancel this edit, then start a new sketch to import geometry.';
        return false;
      }
      const partUnits = session.base.document?.units;
      if (partUnits && sketch.units !== partUnits) {
        this.message = `Use a sketch in ${partUnits} to match this part.`;
        return false;
      }
      sketch = { ...sketch, drawing_id: session.sketchId, edit_state: 'editing' };
    }
    if (!this.transactions.replace({ name: name.trim().slice(0, 120) || 'Imported sketch', sketch }, version)) return false;
    this.selectedAnnotation = '';
    this.selectionIds = [];
    this.extraLayers = [];
    this.selected = '';
    this.setTool('select');
    this.modelChanged();
    this.fit();
    return true;
  }
  exportNative() {
    if (this.busy) return;
    const sketch = this.sketch;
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
    const version = this.transactions.version();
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
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ sketch, name }) => {
          if (!this.openSketch(sketch, name, version)) return;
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
    if (this.sketch.annotations.some((a) => a.status !== 'valid')) {
      this.message = 'Resolve or delete orphan/invalid annotations before DXF export.';
      return;
    }
    const version = this.transactions.version();
    const current = () => this.transactions.isCurrent(version) &&
      (!this.editSession || this.editSession.hasCurrentBase());
    if (!current()) return;
    const name = this.name;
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
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (blob) => {
          this.changeDetector.markForCheck();
          this.busy = false;
          if (!current()) return;
          this.download(blob, `${name}.dxf`);
          this.message = localDxfExport;
        },
        error: () => {
          this.changeDetector.markForCheck();
          this.busy = false;
          if (current()) this.message = 'Export failed. Check geometry values and the backend connection.';
        },
      });
  }
  analyzeTolerances() {
    if (this.busy) return;
    if (this.editSession) {
      if (!this.editSession.matchesCommitted() || !this.transactions.drawing()) {
        this.message = 'Finish or save the sketch before analyzing its geometry.';
        return;
      }
    } else if (!this.transactions.edit(() => {}, this.transactions.version(), false)) {
      return;
    }
    const version = this.transactions.version();
    this.busy = true;
    this.cad
      .extract(this.studySnapshot())
      .pipe(
        trackLoading(this.loading, {
          scope: 'sketch',
          type: 'geometry-extraction',
          variant: 'sketch',
          message: 'Reading geometry and dimensions for tolerance analysis…',
          blocking: true,
        }),
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (extraction) => {
          this.busy = false;
          if (!this.transactions.isCurrent(version) || this.editSession?.matchesCommitted() === false)
            return;
          this.cad.merge(extraction);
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
    const draft = this.editSession?.current();
    if (!draft || this.files.projectSaving() || !this.validateSketch('saving')) return;
    if (draft.sketchId ? await this.publishSketch(false) : this.editSession?.commit()) this.sketchSaved.emit();
  }
  restore() {
    if (this.busy) return;
    this.drawingPoints = [];
    this.start = null;
    this.contextMenu = null;
    try {
      const saved = this.files.savedDocument();
      const base = this.editSession?.current()?.base;
      const target = this.editSession?.current()?.sketchId;
      const projectDrawing = saved?.sketches.find(({ sketch }) => sketch.drawing_id === (target ?? saved.active_sketch_id));
      const baseDrawing = target ? base?.document?.sketches.find(({ sketch }) => sketch.drawing_id === target) :
        base && singleSketchDrawing(base);
      const data = projectDrawing ?? baseDrawing ??
        (!this.scope.accountId ? this.files.readLegacy() : null);
      if (!data) {
        this.message = this.scope.accountId ? 'No saved project drawing found.' : 'No browser save found.';
        return;
      }
      if (data.sketch.schema_version !== 1 || !Array.isArray(data.sketch.entities)) throw Error();
      if (isWorkPlane(data.sketch.plane) && data.sketch.plane !== this.sketch.plane) {
        this.message = `The saved sketch is on ${data.sketch.plane}. Restore a version on ${this.sketch.plane}.`;
        return;
      }
      const savedFeatures = data.sketch.drawing_id !== this.sketch.drawing_id
        ? activeFeatures(projectDrawing ? saved : base?.document ?? null)
        : undefined;
      if (!this.transactions.replace(data, this.transactions.version(), savedFeatures)) return;
      this.selectedAnnotation = '';
      this.selectionIds = [];
      this.extraLayers = [];
      this.selected = '';
      this.setTool('select');
      this.modelChanged();
      this.fit();
      this.message = 'Saved sketch restored.';
    } catch {
      this.message = 'Saved sketch could not be restored.';
    }
  }
  @HostListener('window:keydown', ['$event']) key(event: KeyboardEvent) {
    if (
      !this.active() || event.defaultPrevented ||
      (event.target as HTMLElement)?.closest?.('[role="menu"], [aria-haspopup="menu"], [role="dialog"], summary')
    ) return;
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
