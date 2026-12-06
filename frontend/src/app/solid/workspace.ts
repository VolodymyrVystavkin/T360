import { HttpClient } from '@angular/common/http';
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
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { CadDocumentStore } from '../cad-document/store';
import { activeSketch } from '../cad-document/model';
import { xyWorkPlane } from '../cad-document/work-plane';
import { ProjectWorkspace } from '../accounts/projects';
import { errorMessage } from '../accounts/session';
import { newId } from '../core/id';
import { SketchEditor } from '../dxf/sketch-editor';
import { GeometryInspection, SketchFeature, cadError } from '../dxf/geometry-api';
import { Point, type Sketch } from '../dxf/model';
import { SketchEditSession } from '../dxf/sketch-edit-session';
import { DeferredLoader } from '../loading/deferred-loader';
import { InlineLoader } from '../loading/inline-loader';
import { trackLoading } from '../loading/loading-operation';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingService } from '../loading/loading.service';
import { CadRibbon, CadRibbonControls, CadRibbonTab, CadRibbonCommand } from '../ui/cad-ribbon';
import { SolidModelBrowser } from './model-browser';
import { ModelResult, Operation, Pick, PickMode, SolidFeature, operations } from './model';
import { SolidProperties } from './solid-properties';
import { SolidViewport } from './viewport';
import { ViewportDisplay } from './viewport-display';
import { defaultViewportDisplay } from './viewport-display-settings';
import { CadWorkspaceState, type CadWorkspaceEntry } from './workspace-state';

const projectOperations: Operation[] = ['extrude', 'revolve'];
const booleanOperations: Operation[] = ['union', 'subtract', 'intersect'];

const plannedModelCommands: readonly CadRibbonCommand[] = [
  ['Create', 'sweep', 'Sweep'],
  ['Create', 'loft', 'Loft'],
  ['Create', 'box', 'Box'],
  ['Create', 'cylinder', 'Cylinder'],
  ['Create', 'sphere', 'Sphere'],
  ['Create', 'cone', 'Cone'],
  ['Modify', 'move', 'Move'],
  ['Modify', 'rotate', 'Rotate'],
  ['Modify', 'scale', 'Scale'],
  ['Modify', 'shell', 'Shell'],
  ['Pattern', 'rectangular-pattern', 'Rectangular Pattern'],
  ['Pattern', 'circular-pattern', 'Circular Pattern'],
  ['Pattern', 'mirror', 'Mirror'],
  ['Work Features', 'work-plane', 'Work Plane'],
  ['Work Features', 'work-axis', 'Work Axis'],
  ['Work Features', 'work-point', 'Work Point'],
].map(([group, id, label]) => ({
  group,
  id,
  label,
  icon: 'cube',
  tooltip: `${label} is planned.`,
  planned: true,
  visible: false,
}));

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
    CadRibbonControls,
    DeferredLoader,
    SketchEditor,
    InlineLoader,
    LoadingOverlay,
    NgTemplateOutlet,
    SolidModelBrowser,
    SolidProperties,
    SolidViewport,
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
  private readonly sketchEdit = inject(SketchEditSession);
  private readonly scope = this.documents.snapshot().scope;
  private readonly injector = inject(Injector);
  private readonly loading = inject(LoadingService);
  readonly visibleLoading = this.loading.visible('solid');
  readonly modelPending = this.loading.pending('solid');
  protected readonly exporting = this.loading.visible('solid-export');
  protected readonly saving = this.loading.visible('solid-save');
  private readonly projectSaving = this.loading.pending('solid-save');
  readonly project = inject(ProjectWorkspace);
  readonly sketch = computed(() => this.documents.drawing()?.sketch);
  protected readonly committedSketches = computed(() => this.documents.document()?.sketches ?? []);
  readonly entry = input<CadWorkspaceEntry>({ mode: 'model' });
  readonly analyze = output<void>();
  protected readonly workspaceState = new CadWorkspaceState(this.entry);
  protected readonly xyWorkPlane = xyWorkPlane;
  protected readonly viewportInteraction = computed(() => {
    const mode = this.workspaceState.mode();
    return mode === 'sketch' || mode === 'select-sketch-plane' ? mode : 'model';
  });
  protected readonly modelVisible = computed(() => this.workspaceState.mode() !== 'sketch');
  protected readonly sketchUnits = computed(() => {
    const draft = this.sketchEdit.current();
    return (draft ? draft.working.drawingOrBlank().sketch : this.sketch())?.units ?? null;
  });
  get cadLabel() {
    return this.documents.drawing()?.name ?? 'No active sketch';
  }
  readonly features = this.documents.features;
  profiles = signal<SketchFeature[]>([]);
  model = signal<ModelResult | null>(null);
  busy = signal(false);
  error = signal('');
  protected readonly regenerationError = signal('');
  message = signal('');
  private readonly viewport = viewChild(SolidViewport);
  private readonly ribbon = viewChild(CadRibbon);
  protected readonly sketchEditor = viewChild<SketchEditor>('sketchEditor');
  private readonly xyPlane = viewChild<ElementRef<HTMLButtonElement>>('xyPlane');
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('stepInput');
  private readonly featureEditor = viewChild<ElementRef<HTMLFormElement>>('featureEditor');
  protected readonly mode = signal<PickMode>('solid');
  selection = signal<Pick | null>(null);
  protected readonly displayOptions = signal(defaultViewportDisplay);
  protected readonly featureEditorOpen = computed(() => {
    const mode = this.workspaceState.mode();
    return mode === 'feature-configuration' || mode === 'feature-preview';
  });
  private modelSketch: Sketch | undefined;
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
    return [
      ...projectOperations,
      ...(this.features().length ? (['hole', 'fillet', 'chamfer'] as const) : []),
      ...(this.features().length > 1 ? booleanOperations : []),
    ];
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
    const model = this.model();
    const sketch = this.sketch();
    return !!sketch && model?.drawing_id === sketch.drawing_id && model.revision === sketch.revision;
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

  protected readonly ribbonTabs = computed<readonly CadRibbonTab[]>(() => {
    const sketch = this.sketch();
    const features = this.features();
    const model = this.model();
    const idle = !this.busy() && this.workspaceState.mode() !== 'select-sketch-plane';
    const canBuild = idle && !!sketch?.units && features.length < 30;
    const canProject = canBuild && !!this.profiles().length;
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
            tooltip: sketch ? 'Use Edit Sketch for the existing XY sketch.' : 'Select a sketch plane to start a new sketch.',
            enabled: idle && !sketch,
            action: () => this.selectSketchPlane(),
          },
          {
            id: 'edit-sketch',
            label: 'Edit Sketch',
            icon: 'cad',
            group: 'Sketch',
            tooltip: 'Open the current sketch for editing.',
            enabled: idle && !!sketch,
            action: () => this.editSketch(),
          },
          featureCommand(
            'extrude',
            'Create',
            'cube',
            'Extrude a closed sketch profile.',
            canProject,
          ),
          featureCommand(
            'revolve',
            'Create',
            'arc',
            'Revolve a closed sketch profile around an XY axis.',
            canProject,
          ),
          {
            ...featureCommand(
              'hole',
              'Create',
              'circle',
              'Cut a through hole using a sketch circle.',
              canModify && !!this.circles().length,
            ),
            label: 'Hole',
          },
          featureCommand(
            'fillet',
            'Modify',
            'arc',
            'Round an edge on the displayed T360 feature.',
            canFinishEdge,
          ),
          featureCommand(
            'chamfer',
            'Modify',
            'angular',
            'Bevel an edge on the displayed T360 feature.',
            canFinishEdge,
          ),
          {
            ...featureCommand(
              'union',
              'Modify',
              'layers',
              'Choose Union, Subtract, or Intersect for two model features.',
              canBuild && features.length > 1,
            ),
            id: 'combine',
            label: 'Combine',
            active: activeOperation !== null && booleanOperations.includes(activeOperation),
          },
          ...plannedModelCommands,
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
            id: 'import-step',
            label: 'Import STEP',
            icon: 'import',
            group: 'Interchange',
            tooltip: 'Open a STEP solid for inspection.',
            enabled: idle,
            action: () => this.fileInput()?.nativeElement.click(),
          },
          {
            id: 'export-step',
            label: 'Export STEP',
            icon: 'export',
            group: 'Interchange',
            tooltip: 'Export the displayed T360 feature as STEP.',
            enabled: idle && this.modelCurrent(),
            action: () => this.exportStep(),
          },
          {
            id: 'save-project',
            label: 'Save Project',
            icon: 'save',
            group: 'Project',
            tooltip: 'Save the open project and its feature history.',
            visible: !!this.project.active(),
            enabled: idle && !this.project.saving() && !this.projectSaving(),
            action: () => void this.saveProject(),
          },
        ],
      },
    ];
  });

  constructor() {
    this.destroy.onDestroy(() => this.sketchEdit.cancel());
    effect(() => {
      const modelVisible = this.modelVisible();
      untracked(() => {
        if (modelVisible) this.sketchEdit.cancel();
        else this.sketchEdit.begin();
      });
    });
    let activeDraft: ReturnType<SketchEditSession['current']> = null;
    afterRenderEffect(() => {
      const draft = this.sketchEdit.current();
      const command = this.workspaceState.sketchCommand();
      const editor = this.sketchEditor();
      if (!draft) {
        activeDraft = null;
        return;
      }
      if (!editor) return;
      untracked(() => {
        if (draft !== activeDraft) {
          activeDraft = draft;
          editor.activateSketchSession();
        }
        if (command) {
          this.workspaceState.openSketch();
          editor.ribbonAction(command);
        }
      });
    });
    effect(() => {
      if (!this.modelVisible() || this.busy() || this.documents.snapshot().scope !== this.scope)
        return;
      const sketch = this.sketch();
      untracked(() => this.refreshModel(sketch));
    });
  }

  private selectSketchPlane() {
    this.workspaceState.selectSketchPlane();
    afterNextRender(() => this.xyPlane()?.nativeElement.focus(), { injector: this.injector });
  }

  protected editSketch(unlock = true) {
    const sketch = activeSketch(this.documents.document());
    this.workspaceState.openSketch(unlock ? 'edit' : undefined, sketch?.plane);
  }

  protected switchModelTab(tab: string) {
    if (tab === 'inspect') this.workspaceState.inspect();
    else if (this.workspaceState.mode() === 'inspect') this.workspaceState.openModel();
  }

  protected returnToModel() {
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
    afterNextRender(() => this.featureEditor()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeFeatureEditor() {
    this.returnToModel();
  }

  protected formatGridSpacing(value: number) {
    return Number(value.toPrecision(6)).toString();
  }

  private refreshModel(sketch: Sketch | undefined) {
    if (sketch?.drawing_id === this.modelSketch?.drawing_id &&
        sketch?.revision === this.modelSketch?.revision) return;
    this.modelSketch = sketch;
    this.regenerationError.set('');
    this.profiles.set([]);
    this.profileId = '';
    this.circleId = '';
    const displayed = this.model();
    if (displayed?.drawing_id && displayed.drawing_id !== sketch?.drawing_id) {
      this.model.set(null);
      this.pick(null);
      this.baseId = this.toolId = this.edgeId = '';
    }
    if (sketch && (sketch.entities.length || this.features().length)) this.inspect();
  }

  protected retryRegeneration() {
    this.inspect();
  }

  private inspect() {
    const sketch = this.sketch();
    if (!sketch || this.busy()) return;
    const version = this.documents.snapshot();
    const replaying = this.features().length > 0;
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<GeometryInspection>('/api/v1/geometry/inspect', sketch)
      .pipe(
        trackLoading(
          this.loading,
          {
            scope: 'solid',
            type: 'profile-recognition',
            variant: 'wireframe',
            message: 'Recognizing closed profiles for 3D modeling…',
            blocking: true,
          },
          () => {
            if (replaying) this.regenerationError.set('Stopped waiting for sketch profiles.');
            this.stopWaiting('Stopped waiting for sketch profiles.');
          },
        ),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (report) => {
          this.busy.set(false);
          if (this.documents.snapshot() !== version) return;
          this.profiles.set(report.features.filter((part) => part.kind === 'plate_boundary'));
          this.profileId = this.profiles().at(0)?.id ?? '';
          this.circleId = this.circles().at(0)?.id ?? '';
          this.message.set(report.warnings.join(' '));
          const features = this.features();
          if (features.length) {
            const shown = this.model()?.display_id;
            this.build(features, features.some((feature) => feature.id === shown) ? shown : undefined);
          }
        },
        error: (error) => this.onModelError(error, version, 'Could not read sketch profiles.', replaying),
      });
  }
  chooseOperation(kind: Operation) {
    this.operation = kind;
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
    const id = newId(),
      kind = this.operation;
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
    this.build([...this.features(), feature], feature.id, true, feature.kind);
  }

  protected hasSelectedProfile() {
    return this.profiles().some((profile) => profile.id === this.profileId);
  }

  build(features: readonly SolidFeature[], display_id?: string, save = false, added?: Operation) {
    const sketch = this.sketch();
    if (!sketch || !features.length || this.busy()) return;
    const version = this.documents.snapshot();
    const proposed = structuredClone(features);
    if (added) this.workspaceState.previewFeature();
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<ModelResult>('/api/v1/solids/model', { sketch, features: proposed, display_id })
      .pipe(
        trackLoading(
          this.loading,
          {
            scope: 'solid',
            type: added && booleanOperations.includes(added) ? 'boolean' : 'modeling',
            variant: 'modeling',
            message: added
              ? modelMessages[added]
              : 'Rebuilding feature history and tessellating the model…',
            blocking: true,
          },
          () => {
            if (!save) this.regenerationError.set('Stopped waiting for the solid rebuild.');
            this.stopWaiting('Stopped waiting for the model.');
          },
        ),
        takeUntilDestroyed(this.destroy),
        finalize(() => {
          if (added) this.workspaceState.finishPreview();
        }),
      )
      .subscribe({
        next: (model) => {
          if (this.documents.snapshot() !== version) {
            this.stopWaiting('The document changed during the build. Rebuild the current model.');
            return;
          }
          if (save) {
            this.documents.replaceFeatures(proposed, version);
            this.message.set(this.documents.storageError());
          }
          this.regenerationError.set('');
          this.display(model);
          this.baseId = model.display_id;
          this.toolId = proposed.find((item) => item.id !== this.baseId)?.id ?? '';
        },
        error: (error) => this.onModelError(error, version, 'Could not build the solid.', !save),
      });
  }
  private display(result: ModelResult) {
    this.model.set(result);
    this.selection.set(null);
    this.edgeId = '';
    this.busy.set(false);
  }
  async saveProject() {
    this.error.set('');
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
      this.message.set('Project saved.');
    } catch (error) {
      this.error.set(errorMessage(error, 'Could not save the project.'));
    }
  }
  removeLast() {
    if (!this.features().length || this.busy()) return;
    const remaining = this.features().slice(0, -1);
    if (remaining.length) this.build(remaining, undefined, true);
    else {
      if (!this.documents.replaceFeatures([])) return;
      if (!this.fromProfile) this.operation = 'extrude';
      this.model.set(null);
      this.selection.set(null);
      this.regenerationError.set('');
      this.message.set(this.documents.storageError());
    }
  }
  importStep(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.busy()) return;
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
          this.display(result);
          this.message.set('STEP solid loaded in millimeters.');
        },
        error: (error) => this.onError(error, 'Could not open the STEP file.'),
      });
  }
  exportStep() {
    if (this.busy() || !this.modelCurrent() || !this.features().length) return;
    const request = {
      sketch: this.sketch(),
      features: this.features(),
      display_id: this.model()!.display_id,
    };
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
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 't360-model.step';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
          this.busy.set(false);
          this.message.set('STEP exported.');
        },
        error: (error) => this.onError(error, 'Could not write the STEP file.'),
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
  private onModelError(
    error: unknown,
    version: ReturnType<CadDocumentStore['snapshot']>,
    fallback: string,
    replaying: boolean,
  ) {
    if (this.documents.snapshot() === version) {
      const notice = replaying ? this.regenerationError : this.error;
      notice.set(cadError(error as Parameters<typeof cadError>[0], fallback));
    }
    this.busy.set(false);
  }
}
