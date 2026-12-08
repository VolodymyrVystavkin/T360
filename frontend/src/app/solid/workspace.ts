import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { BreakpointObserver } from '@angular/cdk/layout';
import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatSidenavModule } from '@angular/material/sidenav';
import { catchError, finalize, map, of, Subject, takeUntil, throwError, type Observable } from 'rxjs';
import { CadDocumentStore, type CadDocumentVersion } from '../cad-document/store';
import { CadDraftService } from '../cad-draft.service';
import { checkCadDocument, type CadDocument, type DocumentFeature } from '../cad-document/model';
import { principalWorkPlanes, xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';
import { ProjectWorkspace } from '../accounts/projects';
import { newId } from '../core/id';
import { downloadBlob } from '../core/download';
import { dxfImportMessage, dxfImportName, localDxfExport, placeLocalDxf } from '../dxf/dxf-exchange';
import { SketchEditor } from '../dxf/sketch-editor';
import { GeometryInspection, SketchFeature, cadError } from '../dxf/geometry-api';
import { Point, type Sketch } from '../dxf/model';
import { SketchEditSession, type SketchEditCandidate } from '../dxf/sketch-edit-session';
import { DeferredLoader } from '../loading/deferred-loader';
import { InlineLoader } from '../loading/inline-loader';
import { trackLoading } from '../loading/loading-operation';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingService } from '../loading/loading.service';
import { CadRibbon, CadRibbonTab, CadRibbonCommand } from '../ui/cad-ribbon';
import { UiIcon } from '../ui/icon';
import { SolidModelBrowser } from './model-browser';
import {
  ModelResult, Operation, Pick, PickMode, SolidFeature, isImportedStep, modelDocumentId, operations,
} from './model';
import { modelingSignature, partModelRequest, type PartModelRequest } from './part-model';
import { PartPreviewCache } from './part-preview';
import { SolidProperties } from './solid-properties';
import { SolidViewport } from './viewport';
import { ViewportDisplay } from './viewport-display';
import { defaultViewportDisplay } from './viewport-display-settings';
import { CadWorkspaceState, type CadWorkspaceEntry } from './workspace-state';

const projectOperations: Operation[] = ['extrude', 'revolve'];
const booleanOperations: Operation[] = ['union', 'subtract', 'intersect'];
const compactWorkspace = '(max-width: 1100px)';
declare const T360_VERIFY_WORK_PLANE_SKETCHES: boolean;
type CadPanel = 'browser' | 'properties';
interface ModelOperationContext {
  version: CadDocumentVersion;
  sketchSession: number;
}

interface PendingDxfImport {
  file: File;
  context: ModelOperationContext;
}

const modelMessages: Record<Operation, string> = {
  extrude: 'Extruding the sketch and tessellating the solid…',
  revolve: 'Revolving the profile and tessellating the solid…',
  hole: 'Cutting the hole and tessellating the solid…',
  union: 'Joining the solids and tessellating the result…',
  subtract: 'Subtracting the tool solid and tessellating the result…',
  intersect: 'Intersecting the solids and tessellating the result…',
  fillet: 'Rounding the edge and tessellating the solid…',
  chamfer: 'Beveling the edge and tessellating the solid…',
};

@Component({
  selector: 'solid-workspace',
  imports: [
    FormsModule,
    CadRibbon,
    DeferredLoader,
    SketchEditor,
    InlineLoader,
    LoadingOverlay,
    MatSidenavModule,
    NgTemplateOutlet,
    SolidModelBrowser,
    SolidProperties,
    SolidViewport,
    UiIcon,
    ViewportDisplay,
  ],
  providers: [SketchEditSession],
  templateUrl: './workspace.html',
  styleUrl: './workspace.scss',
})
export class SolidWorkspace {
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  private readonly documents = inject(CadDocumentStore);
  private readonly previewCache = inject(PartPreviewCache);
  private readonly cad = inject(CadDraftService);
  private readonly sketchEdit = inject(SketchEditSession);
  private readonly scope = this.documents.snapshot().scope;
  private readonly injector = inject(Injector);
  private readonly loading = inject(LoadingService);
  private readonly breakpoints = inject(BreakpointObserver);
  protected readonly compactLayout = toSignal(
    this.breakpoints.observe(compactWorkspace).pipe(map((state) => state.matches)),
    { initialValue: this.breakpoints.isMatched(compactWorkspace) },
  );
  protected readonly activePanel = linkedSignal((): CadPanel | null =>
    this.compactLayout() && untracked(this.featureEditorOpen) ? 'properties' : null,
  );
  readonly visibleLoading = this.loading.visible('solid');
  readonly modelPending = this.loading.pending('solid');
  protected readonly exporting = this.loading.visible('solid-export');
  protected readonly saving = this.loading.visible('solid-save');
  private readonly projectSaving = this.loading.pending('solid-save');
  readonly project = inject(ProjectWorkspace);
  readonly sketch = computed(() => this.documents.drawing()?.sketch);
  protected readonly document = this.documents.document;
  protected readonly sketches = this.documents.sketches;
  protected readonly activeSketchId = computed(() => this.sketchEdit.current()?.sketchId ??
    this.document()?.active_sketch_id ?? null);
  protected readonly canStartSketch = computed(() => this.sketches().length < 32 &&
    (!this.sketches().length || !!this.document()?.units));
  protected readonly workPlanes = principalWorkPlanes;
  // The isolated browser build exercises principal-plane authoring before the release gate.
  protected readonly editableSketchPlanes: readonly WorkPlane[] =
    typeof T360_VERIFY_WORK_PLANE_SKETCHES !== 'undefined' && T360_VERIFY_WORK_PLANE_SKETCHES
      ? principalWorkPlanes : [xyWorkPlane];
  private readonly supportsSelectedPlane = computed(() => this.editableSketchPlanes.includes(this.sketch()?.plane ?? xyWorkPlane));
  readonly entry = input<CadWorkspaceEntry>({ mode: 'model' });
  readonly analyze = output<void>();
  protected readonly workspaceState = new CadWorkspaceState(this.entry);
  protected readonly viewportInteraction = computed(() => {
    const mode = this.workspaceState.mode();
    return mode === 'sketch' || mode === 'select-sketch-plane' ? mode : 'model';
  });
  protected readonly modelVisible = computed(() => this.workspaceState.mode() !== 'sketch');
  protected readonly sketchUnits = computed(() => {
    const draft = this.sketchEdit.current();
    return (draft ? draft.working.drawingOrBlank().sketch : this.sketch())?.units ?? null;
  });
  protected readonly selectedSketchName = computed(() => this.documents.drawing()?.name);
  readonly partFeatures = this.documents.partFeatures;
  readonly features = computed(() => this.partFeatures().map(({ recipe }) => recipe));
  profiles = signal<SketchFeature[]>([]);
  model = signal<ModelResult | null>(null);
  busy = signal(false);
  error = signal('');
  protected readonly regenerationError = signal('');
  message = signal('');
  private readonly viewport = viewChild(SolidViewport);
  private readonly ribbon = viewChild(CadRibbon);
  protected readonly sketchEditor = viewChild<SketchEditor>('sketchEditor');
  private readonly planePicker = viewChild<ElementRef<HTMLElement>>('planePicker');
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('stepInput');
  private readonly dxfInput = viewChild<ElementRef<HTMLInputElement>>('dxfInput');
  protected readonly pendingDxfImport = signal<PendingDxfImport | null>(null);
  private readonly cancelDxfImport = new Subject<void>();
  private readonly featureEditor = viewChild<ElementRef<HTMLFormElement>>('featureEditor');
  protected readonly mode = signal<PickMode>('solid');
  selection = signal<Pick | null>(null);
  protected readonly displayOptions = signal(defaultViewportDisplay);
  protected readonly featureEditorOpen = computed(() => {
    const mode = this.workspaceState.mode();
    return mode === 'feature-configuration' || mode === 'feature-preview';
  });
  private readonly documentId = computed(() => this.document()?.document_id);
  private readonly displayFeatureId = linkedSignal(() => {
    const id = this.documentId();
    const cached = untracked(this.previewCache.current)?.result;
    return cached && cached.document_id === id ? cached.display_id : undefined;
  });
  private readonly currentRequest = computed(() => partModelRequest(this.document(), this.displayFeatureId()));
  private readonly currentSignature = computed(() => modelingSignature(this.currentRequest()));
  private readonly renderedSignature = signal<string | undefined>(undefined);
  private attemptedSignature?: string;
  private inspectedSketch?: Sketch;
  protected readonly viewPresets = [
    { id: 'iso', label: 'Isometric' },
    { id: 'top', label: 'Top' },
    { id: 'bottom', label: 'Bottom' },
    { id: 'front', label: 'Front' },
    { id: 'back', label: 'Back' },
    { id: 'right', label: 'Right' },
    { id: 'left', label: 'Left' },
  ] as const;
  private readonly featureOperation = signal<Operation>('extrude');
  get operation() {
    return this.featureOperation();
  }
  set operation(kind: Operation) {
    this.featureOperation.set(kind);
  }
  names = operations;
  get fromProfile() {
    return projectOperations.includes(this.operation);
  }
  get boolean() {
    return booleanOperations.includes(this.operation);
  }
  get finishing() {
    return this.operation === 'fillet' || this.operation === 'chamfer';
  }
  get operationOptions() {
    const options = [
      ...projectOperations,
      ...(this.features().length ? (['hole', 'fillet', 'chamfer'] as const) : []),
      ...(this.features().length > 1 ? booleanOperations : []),
    ];
    return this.supportsSelectedPlane() ? options : options.filter((kind) => !projectOperations.includes(kind) && kind !== 'hole');
  }
  profileId = '';
  baseId = '';
  toolId = '';
  circleId = '';
  edgeId = '';
  depth: number | null = null;
  size: number | null = null;
  angle = 360;
  axisStart: Point = [0, 0];
  axisEnd: Point = [0, 1];
  circles = computed(
    () =>
      this.sketch()?.entities.filter(
        (e) => e.type === 'circle' && !e.construction && e.feature_role !== 'reference',
      ) ?? [],
  );

  body = computed(() => this.model()?.features.find((f) => f.id === this.model()?.display_id));
  private readonly modelCurrent = computed(() => {
    const signature = this.currentSignature();
    return !!signature && signature === this.renderedSignature() && this.model()?.schema_version === 2;
  });
  selectedFace = computed(() =>
    this.selection()?.kind === 'face'
      ? this.model()?.faces.find((face) => face.id === this.selection()?.id)
      : null,
  );
  selectedEdge = computed(() =>
    this.selection()?.kind === 'edge'
      ? this.model()?.edges.find((edge) => edge.id === this.selection()?.id)
      : null,
  );

  private readonly idle = computed(() => !this.busy() && this.workspaceState.mode() !== 'select-sketch-plane');
  private readonly canExportStep = computed(() => this.idle() && this.modelCurrent() &&
    this.modelVisible() && !this.sketchEdit.current());
  protected readonly ribbonActions = computed<readonly CadRibbonCommand[]>(() =>
    this.project.active() ? [{
      id: 'save-project',
      label: 'Save Project',
      icon: 'save',
      tooltip: 'Save the complete part and feature history to your account.',
      emphasis: 'secondary',
      enabled: this.idle() && !this.project.saving() && !this.projectSaving(),
      action: () => void this.saveProject(),
    }] : [],
  );

  protected readonly ribbonTabs = computed<readonly CadRibbonTab[]>(() => {
    const sketch = this.sketch();
    const features = this.features();
    const model = this.model();
    const idle = this.idle();
    const canBuild = idle && !!this.document()?.units && features.length < 30;
    const canProject = canBuild && this.supportsSelectedPlane() && !!this.profiles().length;
    const canModify = canBuild && !!features.length;
    const viewport = this.viewport();
    const canNavigate = !!viewport && !viewport.unavailable() && !this.modelPending();
    const canSelect = idle && !!model && canNavigate;
    const canFinishEdge =
      canModify &&
      canSelect &&
      this.modelCurrent() &&
      features.some((feature) => feature.id === model?.display_id);
    const activeOperation = this.featureEditorOpen() ? this.operation : null;
    const featureCommand = (
      kind: Operation,
      group: string,
      icon: string,
      tooltip: string,
      enabled: boolean,
    ): CadRibbonCommand => ({
      id: kind,
      label: operations[kind],
      group,
      icon,
      tooltip,
      enabled,
      active: activeOperation === kind,
      action: () => this.openFeatureEditor(kind),
    });

    return [
      {
        id: 'model',
        label: 'Model',
        commands: [
          {
            id: 'start-sketch',
            label: 'Start 2D Sketch',
            icon: 'plus',
            group: 'Sketch',
            tooltip: 'Choose a work plane for an independent sketch.',
            enabled: idle && this.canStartSketch(),
            action: () => this.selectSketchPlane(),
          },
          {
            id: 'edit-sketch',
            label: 'Edit Sketch',
            icon: 'cad',
            group: 'Sketch',
            tooltip: 'Open the current sketch for editing.',
            visible: !!sketch,
            enabled: idle && !!sketch && this.editableSketchPlanes.includes(sketch.plane),
            action: () => this.editSketch(),
          },
          featureCommand(
            'extrude',
            'Features',
            'cube',
            'Extrude a closed sketch profile.',
            canProject,
          ),
          featureCommand(
            'revolve',
            'Features',
            'arc',
            'Revolve a closed profile around an axis in its sketch plane.',
            canProject,
          ),
          {
            ...featureCommand(
              'hole',
              'Features',
              'circle',
              'Cut a through hole using a sketch circle.',
              canModify && this.supportsSelectedPlane() && !!this.circles().length,
            ),
            label: 'Hole',
            menu: 'Modify',
          },
          {
            ...featureCommand('fillet', 'Features', 'arc', 'Round an edge on the displayed T360 feature.', canFinishEdge),
            menu: 'Modify',
          },
          {
            ...featureCommand('chamfer', 'Features', 'angular', 'Bevel an edge on the displayed T360 feature.', canFinishEdge),
            menu: 'Modify',
          },
          {
            ...featureCommand(
              'union',
              'Features',
              'layers',
              'Choose Union, Subtract, or Intersect for two model features.',
              canBuild && features.length > 1,
            ),
            id: 'combine',
            label: 'Combine',
            menu: 'Modify',
            active: activeOperation !== null && booleanOperations.includes(activeOperation),
          },
        ],
      },
      {
        id: 'inspect',
        label: 'Inspect',
        commands: [
          ...(['solid', 'face', 'edge'] as const).map((kind) => ({
            id: 'select-' + kind,
            label: { solid: 'Solid', face: 'Face', edge: 'Edge' }[kind],
            group: 'Selection',
            icon: { solid: 'cube', face: 'rectangle', edge: 'line' }[kind],
            tooltip: `Select a ${kind} to show its properties.`,
            enabled: canSelect,
            active: this.mode() === kind,
            action: () => this.selectMode(kind),
          })),
          {
            id: 'clear-selection',
            label: 'Clear Selection',
            group: 'Selection',
            icon: 'close',
            tooltip: 'Clear the current model selection.',
            enabled: canSelect && !!this.selection(),
            action: () => this.pick(null),
          },
        ],
      },
      {
        id: 'view',
        label: 'View',
        commands: [
          ...this.viewPresets.map((view) => ({
            id: 'view-' + view.id,
            label: view.label,
            icon: view.id === 'iso' ? 'cube' : 'rectangle',
            group: 'Orientation',
            menu: 'Standard views',
            tooltip: `Set the camera to ${view.label}.`,
            enabled: canNavigate,
            active:
              viewport?.currentView()?.id === (view.id === 'iso' ? 'top-front-right' : view.id),
            action: () => this.viewport()?.view(view.id),
          })),
          {
            id: 'fit-view',
            label: 'Home',
            icon: 'fit',
            group: 'Orientation',
            tooltip: 'Fit the scene in the home isometric view.',
            enabled: canNavigate,
            action: () => this.viewport()?.home(),
          },
          ...[false, true].map((orthographic) => ({
            id: orthographic ? 'orthographic' : 'perspective',
            label: orthographic ? 'Orthographic' : 'Perspective',
            icon: orthographic ? 'rectangle' : 'cube',
            group: 'Projection',
            tooltip: orthographic ? 'Show parallel projection.' : 'Show perspective projection.',
            enabled: canNavigate,
            active: viewport?.orthographic() === orthographic,
            action: () => this.viewport()?.projection(orthographic),
          })),
        ],
      },
      {
        id: 'tools',
        label: 'Tools',
        commands: [
          {
            id: 'analyze-sketch',
            label: 'Analyze Selected Sketch',
            icon: 'analysis',
            group: 'Engineering',
            tooltip: 'Use the selected sketch as the source for a CAD tolerance analysis.',
            enabled: idle && !!sketch?.entities.length,
            action: () => this.analyzeSelectedSketch(),
          },
          {
            id: 'import-dxf',
            label: 'Import DXF as sketch',
            icon: 'import',
            group: 'Interchange',
            menu: 'DXF files',
            tooltip: 'Choose a planar DXF and place it on a sketch plane.',
            enabled: idle && this.canStartSketch(),
            action: () => this.dxfInput()?.nativeElement.click(),
          },
          {
            id: 'export-dxf',
            label: 'Export selected sketch as DXF',
            icon: 'export',
            group: 'Interchange',
            menu: 'DXF files',
            tooltip: 'Export the selected sketch in its local coordinates and drawing units.',
            enabled: idle && !!sketch?.units,
            action: () => this.exportSketchDxf(),
          },
          {
            id: 'import-step',
            label: 'Import STEP',
            icon: 'import',
            group: 'Interchange',
            menu: 'STEP files',
            tooltip: 'Open a STEP solid for inspection.',
            enabled: idle,
            action: () => this.fileInput()?.nativeElement.click(),
          },
          {
            id: 'export-step',
            label: 'Export STEP',
            icon: 'export',
            group: 'Interchange',
            menu: 'STEP files',
            tooltip: 'Export the displayed T360 feature as STEP.',
            enabled: this.canExportStep(),
            action: () => this.exportStep(),
          },
        ],
      },
    ];
  });

  constructor() {
    this.destroy.onDestroy(() => this.sketchEdit.cancel());
    effect(() => {
      const entry = this.entry();
      untracked(() => {
        this.clearDxfImport();
        if (entry.mode !== 'sketch') {
          this.sketchEdit.cancel();
          return;
        }
        if (this.sketchEdit.current()) return;
        const id = entry.sketchId ?? this.document()?.active_sketch_id;
        if (id && !this.documents.getSketch(id)) {
          this.returnToModel();
          this.error.set('The source sketch is unavailable in this project. Select a sketch in the Model Browser.');
        } else if (id) this.editSketch(id);
        else this.openNewSketch(xyWorkPlane);
      });
    });
    let activeDraft: ReturnType<SketchEditSession['current']> = null;
    afterRenderEffect(() => {
      const draft = this.sketchEdit.current();
      const editor = this.sketchEditor();
      if (!draft) {
        activeDraft = null;
      } else if (editor && draft !== activeDraft) {
        activeDraft = draft;
        untracked(() => editor.activateSketchSession());
      }
    });
    effect((onCleanup) => {
      if (!this.modelVisible() || untracked(this.documents.snapshot).scope !== this.scope) return;
      const sketch = this.sketch();
      untracked(() => onCleanup(this.inspectSketch(sketch)));
    });
    effect(() => {
      if (!this.modelVisible() || this.busy() || this.documents.snapshot().scope !== this.scope) return;
      const request = this.currentRequest();
      untracked(() => this.refreshModel(request));
    });
  }

  protected selectSketchPlane() {
    if (!this.idle() || !this.canStartSketch()) return;
    this.showPlanePicker();
  }

  protected choosePlane(plane: WorkPlane) {
    if (this.workspaceState.mode() !== 'select-sketch-plane' || this.busy() || this.modelPending()) return;
    const pending = this.pendingDxfImport();
    if (this.editableSketchPlanes.includes(plane) && this.canStartSketch()) {
      if (pending) this.loadDxf(pending, plane);
      else this.openNewSketch(plane);
    } else if (!pending) this.workspaceState.selectSketchPlane(plane);
  }

  protected chooseOriginPlane(plane: WorkPlane) {
    if (!this.modelVisible() || this.busy() || this.modelPending()) return;
    this.showPlanePicker();
    this.choosePlane(plane);
  }

  private showPlanePicker(preview?: WorkPlane) {
    this.activePanel.set(null);
    this.workspaceState.selectSketchPlane(preview);
    afterNextRender(() => {
      const picker = this.planePicker()?.nativeElement;
      (picker?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
        picker?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
    }, { injector: this.injector });
  }

  private openNewSketch(plane: WorkPlane, name?: string, sketch?: Sketch) {
    this.error.set('');
    try {
      if (!this.editableSketchPlanes.includes(plane)) throw new Error(`Editing ${plane} sketches requires plane-aware CAD support.`);
      if (!this.sketchEdit.beginNewSketch({ name, sketch, plane })) return;
      this.activePanel.set(null);
      this.workspaceState.openSketch(plane);
    } catch (error) {
      this.returnToModel();
      this.error.set(error instanceof Error ? error.message : 'Could not start this sketch.');
    }
  }

  protected editSketch(id = this.document()?.active_sketch_id) {
    if (!id || this.busy()) return;
    const sketch = this.documents.getSketch(id)?.sketch;
    if (!sketch) return;
    if (!this.editableSketchPlanes.includes(sketch.plane)) {
      this.showPlanePicker(sketch.plane);
      return;
    }
    if (!this.sketchEdit.beginEditSketch(id)) return;
    this.activePanel.set(null);
    this.workspaceState.openSketch(sketch.plane);
  }

  protected selectSketch(id: string) {
    if (!this.busy()) this.documents.selectSketch(id);
  }

  protected renameSketch(action: { id: string; name: string }) {
    this.updateSketchList(() => this.documents.renameSketch(action.id, action.name));
  }

  protected setSketchVisibility(action: { id: string; visible: boolean }) {
    this.updateSketchList(() => this.documents.setSketchVisible(action.id, action.visible));
  }

  protected duplicateSketch(id: string) {
    this.updateSketchList(() => this.documents.duplicateSketch(id));
  }

  protected deleteSketch(id: string) {
    this.updateSketchList(() => this.documents.deleteSketch(id));
  }

  protected setPartUnits(units: string) {
    this.updateSketchList(() => this.documents.assignPartUnits(units));
  }

  private updateSketchList(edit: () => unknown) {
    if (this.busy() || !this.modelVisible()) return;
    try {
      this.error.set('');
      edit();
      this.message.set(this.documents.storageError());
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Could not update the sketch list.');
    }
  }

  protected openPanel(panel: CadPanel) {
    const sketch = this.sketchEditor();
    if (sketch && !this.modelVisible()) {
      if (panel === 'browser') sketch.leftPanelOpen = true;
      else sketch.rightPanelOpen = true;
    }
    this.activePanel.set(panel);
  }

  protected closePanel(panel: CadPanel) {
    if (this.activePanel() === panel) this.activePanel.set(null);
  }

  protected switchModelTab(tab: string) {
    if (tab === 'inspect') this.workspaceState.inspect();
    else if (this.workspaceState.mode() === 'inspect') this.workspaceState.openModel();
  }

  protected returnToModel() {
    this.clearDxfImport();
    this.sketchEdit.cancel();
    this.activePanel.set(null);
    this.workspaceState.openModel();
    this.ribbon()?.activeTab.set('model');
    afterNextRender(() => this.ribbon()?.focusActiveTab(), { injector: this.injector });
  }

  protected saveSketch() {
    this.returnToModel();
    if (this.project.active()) void this.saveProject();
  }

  private openFeatureEditor(kind: Operation) {
    this.chooseOperation(kind);
    this.workspaceState.configureFeature();
    if (this.compactLayout()) this.openPanel('properties');
    else afterNextRender(() => this.featureEditor()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeFeatureEditor() {
    this.returnToModel();
  }

  protected formatGridSpacing(value: number) {
    return Number(value.toPrecision(6)).toString();
  }

  private inspectSketch(sketch: Sketch | undefined): () => void {
    if (sketch === this.inspectedSketch) return () => {};
    this.profiles.set([]);
    this.profileId = '';
    this.circleId = this.circles().at(0)?.id ?? '';
    this.inspectedSketch = undefined;
    if (!sketch?.entities.length || !this.editableSketchPlanes.includes(sketch.plane)) return () => {};
    const inspection = this.http.post<GeometryInspection>('/api/v1/geometry/inspect', sketch).subscribe({
      next: (report) => {
        if (this.sketch() !== sketch || this.documents.snapshot().scope !== this.scope) return;
        this.inspectedSketch = sketch;
        this.profiles.set(report.features.filter((part) => part.kind === 'plate_boundary'));
        this.profileId = this.profiles().at(0)?.id ?? '';
        if (report.warnings.length) this.message.set(report.warnings.join(' '));
      },
      error: (error) => {
        if (this.sketch() === sketch && this.documents.snapshot().scope === this.scope) {
          this.error.set(cadError(error, 'Could not read the selected sketch profiles.'));
        }
      },
    });
    return () => inspection.unsubscribe();
  }

  private refreshModel(request: PartModelRequest | null) {
    const signature = modelingSignature(request);
    if (signature === this.attemptedSignature) return;
    this.attemptedSignature = signature;
    const shownId = modelDocumentId(this.model());
    if (shownId && shownId !== this.document()?.document_id) this.display(null);
    if (!request) {
      this.previewCache.clear();
      if (!isImportedStep(this.model())) this.display(null);
      if (this.partFeatures().length) this.regenerationError.set('Assign part units before rebuilding the solid.');
      return;
    }
    if (this.modelCurrent()) {
      this.regenerationError.set('');
      return;
    }
    const cached = this.previewCache.current();
    if (cached && cached.signature === signature) this.acceptModel(request, cached.result);
    else this.build(this.partFeatures(), request.display_id);
  }

  protected retryRegeneration() {
    this.build(this.partFeatures(), this.displayFeatureId());
  }

  readonly validateSketchEdit = (candidate: SketchEditCandidate): Observable<(() => void) | undefined> => {
    const feature = candidate.document.features.find(({ sketch_id }) => sketch_id === candidate.sketchId);
    if (!feature) return of(undefined);
    const request = partModelRequest(candidate.document, this.displayFeatureId());
    if (!request) return throwError(() => new Error('Assign part units to rebuild this sketch’s features.'));
    if (modelingSignature(request) === this.renderedSignature()) return of(undefined);
    return this.requestModel(request, candidate.document).pipe(map((result) => () => {
      this.acceptModel(request, result);
      this.message.set('Sketch updated and dependent features rebuilt.');
    }));
  };

  chooseOperation(kind: Operation) {
    this.operation = kind;
    if (!this.features().some(({ id }) => id === this.baseId)) {
      this.baseId = this.displayFeatureId() ?? this.features().at(-1)?.id ?? '';
    }
    if (!this.toolId || this.toolId === this.baseId) {
      this.toolId = this.features().find(({ id }) => id !== this.baseId)?.id ?? '';
    }
    if (this.finishing) {
      this.mode.set('edge');
      this.baseId = this.body()?.id ?? '';
      this.edgeId = this.selectedEdge()?.id ?? '';
    }
  }
  selectMode(mode: PickMode) {
    this.mode.set(mode);
    this.selection.set(null);
  }
  pick(pick: Pick | null) {
    this.selection.set(pick);
    if (this.mode() === 'edge') this.edgeId = pick?.id ?? '';
  }
  add() {
    if (!this.modelVisible() || this.busy()) return;
    const kind = this.operation;
    if (!this.supportsSelectedPlane() && (projectOperations.includes(kind) || kind === 'hole')) {
      this.error.set('Select an XY sketch to create this feature.');
      return;
    }
    const id = newId();
    let feature: SolidFeature;
    if (kind === 'extrude') {
      if (!this.hasSelectedProfile() || !this.depth || this.depth <= 0) {
        this.error.set('Choose a closed profile and enter a positive extrusion depth.');
        return;
      }
      feature = { id, kind, boundary_id: this.profileId, depth: this.depth, hole_ids: [] };
    } else if (kind === 'revolve') {
      if (!this.hasSelectedProfile()) return;
      feature = {
        id,
        kind,
        boundary_id: this.profileId,
        axis: [this.axisStart, this.axisEnd],
        angle: this.angle,
      };
    } else if (kind === 'hole') {
      if (!this.circleId || !this.baseId) return;
      feature = { id, kind, base_id: this.baseId, circle_id: this.circleId };
    } else if (kind === 'fillet' || kind === 'chamfer') {
      if (
        !this.baseId ||
        !this.edgeId ||
        !this.size ||
        this.size <= 0 ||
        !this.modelCurrent() ||
        this.baseId !== this.body()?.id
      ) {
        this.error.set(
          'Display the base solid, select an edge in the viewport and enter a positive size.',
        );
        return;
      }
      feature = { id, kind, base_id: this.baseId, edge_id: this.edgeId, size: this.size };
    } else {
      if (!this.baseId || !this.toolId || this.baseId === this.toolId) {
        this.error.set('Choose two distinct model features.');
        return;
      }
      feature = { id, kind, base_id: this.baseId, tool_id: this.toolId };
    }
    const owner = kind === 'extrude' || kind === 'revolve' || kind === 'hole'
      ? this.sketch()?.drawing_id
      : this.partFeatures().find(({ recipe }) => 'base_id' in feature && recipe.id === feature.base_id)?.sketch_id;
    if (!owner) {
      this.error.set('Select a source sketch and base feature for this operation.');
      return;
    }
    this.build([...this.partFeatures(), { sketch_id: owner, recipe: feature }], feature.id, true, feature.kind);
  }

  protected hasSelectedProfile() {
    return this.profiles().some((profile) => profile.id === this.profileId);
  }

  build(features: readonly DocumentFeature[], display?: string, save = false, added?: Operation) {
    const context = this.modelOperationContext();
    const { version } = context;
    if (!version.document || !features.length || this.busy() || !this.modelOperationCurrent(context)) return;
    const proposed = save ? {
      ...version.document, revision: version.document.revision + 1, features: structuredClone([...features]),
    } : version.document;
    try {
      checkCadDocument(proposed);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Could not build the part.');
      return;
    }
    const request = partModelRequest(proposed, display);
    if (!request) return;
    if (added) this.workspaceState.previewFeature();
    this.busy.set(true);
    this.error.set('');
    this.requestModel(request, proposed).pipe(
      trackLoading(this.loading, {
        scope: 'solid',
        type: added && booleanOperations.includes(added) ? 'boolean' : 'modeling',
        variant: 'modeling',
        message: added ? modelMessages[added] : 'Rebuilding feature history and tessellating the model…',
        blocking: true,
      }, () => {
        if (!save) this.regenerationError.set('Stopped waiting for the solid rebuild.');
        this.stopWaiting('Stopped waiting for the model.');
      }),
      takeUntilDestroyed(this.destroy),
      finalize(() => { if (added) this.workspaceState.finishPreview(); }),
    ).subscribe({
      next: (result) => {
        if (!this.modelOperationCurrent(context) ||
            (save && !this.documents.replacePartFeatures(proposed.features, version))) {
          this.busy.set(false);
          if (this.documents.snapshot().scope === this.scope) {
            this.message.set('The part changed during the build. Try again with the current history.');
          }
          this.attemptedSignature = undefined;
          return;
        }
        if (save) this.message.set(this.documents.storageError());
        this.acceptModel(request, result);
      },
      error: (error) => {
        if (this.modelOperationCurrent(context)) {
          (save ? this.error : this.regenerationError).set(error.message);
        } else {
          this.attemptedSignature = undefined;
        }
        this.busy.set(false);
      },
    });
  }

  private requestModel(request: PartModelRequest, document: CadDocument) {
    return this.http.post<ModelResult>('/api/v1/solids/model', request).pipe(
      map((result) => {
        const sources = result.source_sketches;
        if (result.schema_version !== 2 || result.document_id !== request.document_id ||
            result.document_revision !== request.document_revision || result.display_id !== request.display_id ||
            sources?.length !== request.sketches.length || request.sketches.some((sketch, index) =>
              sketch.drawing_id !== sources[index].drawing_id || sketch.revision !== sources[index].revision) ||
            result.features.length !== request.features.length || result.features.some((feature, index) =>
              feature.id !== request.features[index].recipe.id || feature.sketch_id !== request.features[index].sketch_id)) {
          throw new Error('The server returned a model for a different part state. Retry the rebuild.');
        }
        return result;
      }),
      catchError((error) => {
        const detail = error.error?.detail;
        const message = cadError(error, error instanceof Error && !(error instanceof HttpErrorResponse)
          ? error.message : 'Could not build the part. Review the sketch and feature settings.');
        const index = document.features.findIndex(({ recipe }) => recipe.id === detail?.feature_id);
        const name = document.sketches.find(({ sketch }) => sketch.drawing_id === detail?.sketch_id)?.name;
        if (index < 0 || !name) return throwError(() => new Error(message));
        const recipe = document.features[index].recipe;
        return throwError(() => new Error(`${operations[recipe.kind]} ${index + 1} (${name}). ${message}`));
      }),
    );
  }

  private acceptModel(request: PartModelRequest, result: ModelResult) {
    const signature = modelingSignature(request);
    if (signature) this.previewCache.remember(signature, result);
    this.attemptedSignature = signature;
    this.renderedSignature.set(signature);
    this.displayFeatureId.set(result.display_id);
    this.regenerationError.set('');
    this.display(result);
    this.baseId = result.display_id;
    this.toolId = request.features.find(({ recipe }) => recipe.id !== this.baseId)?.recipe.id ?? '';
  }

  private display(result: ModelResult | null) {
    this.model.set(result);
    this.selection.set(null);
    this.edgeId = '';
    this.busy.set(false);
  }

  private modelOperationContext(): ModelOperationContext {
    return { version: this.documents.snapshot(), sketchSession: this.sketchEdit.generation };
  }

  private modelOperationCurrent({ version, sketchSession }: ModelOperationContext) {
    return version.scope === this.scope && this.documents.hasCurrentContent(version) &&
      this.modelVisible() && !this.sketchEdit.current() && this.sketchEdit.generation === sketchSession;
  }
  async saveProject() {
    if (!this.project.active() || this.project.saving()) return;
    try {
      await this.loading.run(
        {
          scope: 'solid-save',
          type: 'project-save',
          variant: 'inline',
          message: 'Saving the project…',
        },
        () => this.project.save(),
      );
    } catch {
      // ProjectWorkspace exposes the failure in the shared project status.
    }
  }
  removeLast() {
    if (!this.partFeatures().length || this.busy()) return;
    const remaining = this.partFeatures().slice(0, -1);
    if (remaining.length) this.build(remaining, undefined, true);
    else {
      if (!this.documents.replacePartFeatures([])) return;
      this.previewCache.clear();
      if (!this.fromProfile) this.operation = 'extrude';
      this.display(null);
      this.displayFeatureId.set(undefined);
      this.regenerationError.set('');
      this.message.set(this.documents.storageError());
    }
  }
  protected importSketchDxf(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const context = this.modelOperationContext();
    if (!file || !this.idle() || !this.canStartSketch() || !this.modelOperationCurrent(context)) return;
    if (!/\.dxf$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
      this.error.set('Choose an ASCII DXF file up to 5 MiB.');
      return;
    }
    this.error.set('');
    this.pendingDxfImport.set({ file, context });
    this.showPlanePicker();
  }

  private clearDxfImport() {
    if (!this.pendingDxfImport()) return;
    this.pendingDxfImport.set(null);
    this.cancelDxfImport.next();
  }

  private closeDxfPicker() {
    if (this.workspaceState.mode() === 'select-sketch-plane' && !this.sketchEdit.current()) this.returnToModel();
    else this.clearDxfImport();
  }

  private loadDxf({ file, context }: PendingDxfImport, plane: WorkPlane) {
    if (!this.modelOperationCurrent(context)) {
      this.closeDxfPicker();
      this.error.set('The part changed. Select the DXF file again.');
      return;
    }
    this.busy.set(true);
    this.http.post<Sketch>('/api/v1/drawings/import-dxf', file, {
      headers: { 'Content-Type': 'application/dxf' },
    }).pipe(
      trackLoading(this.loading, {
        scope: 'solid', type: 'dxf-import', variant: 'sketch',
        message: 'Importing DXF as a separate sketch…', blocking: true,
      }, () => {
        this.returnToModel();
        this.stopWaiting('Stopped waiting for the DXF import.');
      }),
      takeUntil(this.cancelDxfImport),
      takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: (sketch) => {
        if (!this.modelOperationCurrent(context)) {
          this.closeDxfPicker();
          return;
        }
        try {
          const placed = placeLocalDxf(sketch, plane, context.version.document?.units);
          this.pendingDxfImport.set(null);
          this.openNewSketch(plane, dxfImportName(file), placed);
          this.message.set(dxfImportMessage(placed));
        } catch (error) {
          this.returnToModel();
          this.error.set(error instanceof Error ? error.message : 'Could not place the DXF drawing.');
        }
      },
      error: (error) => {
        if (this.modelOperationCurrent(context)) this.onError(error, 'Could not import the DXF sketch.');
        this.closeDxfPicker();
      },
    });
  }

  protected exportSketchDxf() {
    const context = this.modelOperationContext();
    const drawing = this.documents.drawing();
    if (!drawing?.sketch.units || !this.idle() || !this.modelOperationCurrent(context)) return;
    this.busy.set(true);
    this.error.set('');
    this.http.post('/api/v1/drawings/export-dxf', drawing.sketch, { responseType: 'blob' }).pipe(
      trackLoading(this.loading, {
        scope: 'solid-export', type: 'dxf-export', variant: 'inline', message: 'Exporting the selected sketch…',
      }),
      takeUntilDestroyed(this.destroy),
    ).subscribe({
      next: (blob) => {
        this.busy.set(false);
        if (!this.modelOperationCurrent(context) || this.sketch() !== drawing.sketch) return;
        downloadBlob(blob, drawing.name + '.dxf');
        this.message.set(localDxfExport);
      },
      error: (error) => {
        this.busy.set(false);
        if (this.modelOperationCurrent(context)) this.onError(error, 'Could not export the selected sketch.');
      },
    });
  }

  private analyzeSelectedSketch() {
    const sketch = this.sketch();
    if (!sketch || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.cad.extract(sketch).pipe(
      trackLoading(this.loading, {
        scope: 'solid', type: 'geometry-extraction', variant: 'sketch',
        message: 'Reading the selected sketch for tolerance analysis…', blocking: true,
      }, () => this.stopWaiting('Stopped waiting for the sketch analysis.')),
      takeUntilDestroyed(this.destroy),
    ).subscribe({
      next: (result) => {
        this.busy.set(false);
        if (this.documents.snapshot().scope !== this.scope || this.documents.getSketch(sketch.drawing_id)?.sketch !== sketch) return;
        this.cad.merge(result);
        this.analyze.emit();
      },
      error: (error) => this.onError(error, 'Could not extract the selected sketch for tolerance analysis.'),
    });
  }
  importStep(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const context = this.modelOperationContext();
    if (!file || this.busy() || !this.modelOperationCurrent(context)) return;
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<ModelResult>('/api/v1/solids/import-step', file)
      .pipe(
        trackLoading(
          this.loading,
          {
            scope: 'solid',
            type: 'step-import',
            variant: 'wireframe',
            message: 'Importing STEP and preparing its display mesh…',
            blocking: true,
          },
          () => this.stopWaiting('Stopped waiting for STEP import. Your last model is still open.'),
        ),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (result) => {
          if (!this.modelOperationCurrent(context)) {
            this.busy.set(false);
            return;
          }
          this.display(result);
          this.message.set('STEP solid loaded in millimeters.');
        },
        error: (error) => {
          this.busy.set(false);
          if (this.modelOperationCurrent(context)) this.onError(error, 'Could not open the STEP file.');
        },
      });
  }
  exportStep() {
    const context = this.modelOperationContext();
    if (!this.canExportStep() || !this.modelOperationCurrent(context)) return;
    const request = this.currentRequest();
    if (!request) return;
    this.busy.set(true);
    this.error.set('');
    this.http
      .post('/api/v1/solids/export-step', request, { responseType: 'blob' })
      .pipe(
        trackLoading(this.loading, {
          scope: 'solid-export',
          type: 'step-export',
          variant: 'inline',
          message: 'Exporting STEP…',
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (blob) => {
          this.busy.set(false);
          if (!this.modelOperationCurrent(context) || !this.modelCurrent()) return;
          downloadBlob(blob, 't360-model.step');
          this.message.set('STEP exported.');
        },
        error: (error) => {
          this.busy.set(false);
          if (this.modelOperationCurrent(context)) this.onError(error, 'Could not write the STEP file.');
        },
      });
  }
  private stopWaiting(message: string) {
    this.busy.set(false);
    this.message.set(message);
  }
  label(feature: SolidFeature) {
    return (
      this.names[feature.kind] +
      ' ' +
      (this.features().findIndex((item) => item.id === feature.id) + 1)
    );
  }
  private onError(error: unknown, fallback: string) {
    this.error.set(cadError(error as Parameters<typeof cadError>[0], fallback));
    this.busy.set(false);
  }
}
