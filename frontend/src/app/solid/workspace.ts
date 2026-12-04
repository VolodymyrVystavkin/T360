import { HttpClient } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { CadDraftService } from '../cad-draft.service';
import { ProjectWorkspace, solidHistoryKey } from '../accounts/projects';
import { errorMessage } from '../accounts/session';
import { WorkspaceStorage } from '../core/workspace-storage';
import { newId } from '../core/id';
import { GeometryInspection, SketchFeature, cadError } from '../dxf/geometry-api';
import { Point } from '../dxf/model';
import type { RibbonAction } from '../dxf/sketch-ribbon';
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

const projectOperations: Operation[] = ['extrude', 'revolve'];
const booleanOperations: Operation[] = ['union', 'subtract', 'intersect'];
export type SketchEntryAction = Extract<RibbonAction, 'start' | 'edit' | 'finish'>;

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
    InlineLoader,
    LoadingOverlay,
    SolidModelBrowser,
    SolidProperties,
    SolidViewport,
    ViewportDisplay,
  ],
  templateUrl: './workspace.html',
  styleUrl: './workspace.scss',
})
export class SolidWorkspace implements OnInit {
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  private cad = inject(CadDraftService);
  private storage = inject(WorkspaceStorage);
  private readonly injector = inject(Injector);
  private readonly loading = inject(LoadingService);
  readonly visibleLoading = this.loading.visible('solid');
  readonly modelPending = this.loading.pending('solid');
  protected readonly exporting = this.loading.visible('solid-export');
  protected readonly saving = this.loading.visible('solid-save');
  private readonly projectSaving = this.loading.pending('solid-save');
  private scope = this.storage.scope();
  readonly project = inject(ProjectWorkspace);
  sketch = computed(() => this.cad.drawing()?.sketch);
  openSketch = output<SketchEntryAction | undefined>();
  get cadLabel() {
    return this.cad.drawing()?.name ?? 'No active sketch';
  }
  features = signal<SolidFeature[]>([]);
  profiles = signal<SketchFeature[]>([]);
  model = signal<ModelResult | null>(null);
  busy = signal(false);
  error = signal('');
  message = signal('');
  private readonly viewport = viewChild(SolidViewport);
  private readonly ribbon = viewChild(CadRibbon);
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('stepInput');
  private readonly featureEditor = viewChild<ElementRef<HTMLFormElement>>('featureEditor');
  protected readonly mode = signal<PickMode>('solid');
  selection = signal<Pick | null>(null);
  protected readonly orthographic = signal(false);
  protected readonly displayOptions = signal(defaultViewportDisplay);
  protected readonly featureEditorOpen = signal(false);
  protected readonly viewPresets = [
    { id: 'iso', label: 'Isometric' },
    { id: 'top', label: 'Top' },
    { id: 'front', label: 'Front' },
    { id: 'right', label: 'Right' },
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
    const idle = !this.busy();
    const canBuild = idle && !!sketch?.units && features.length < 30;
    const canProject = canBuild && !!this.profiles().length;
    const canModify = canBuild && !!features.length;
    const viewport = this.viewport();
    const canNavigate = !!viewport && !viewport.unavailable() && !this.modelPending();
    const canSelect = idle && !!model && canNavigate;
    const canFinishEdge =
      canModify &&
      canSelect &&
      model?.drawing_id === sketch?.drawing_id &&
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
            tooltip: 'Start a new XY sketch. Undo restores the previous sketch geometry.',
            enabled: idle,
            action: () => this.openSketch.emit('start'),
          },
          {
            id: 'edit-sketch',
            label: 'Edit Sketch',
            icon: 'cad',
            group: 'Sketch',
            tooltip: 'Open the current sketch for editing.',
            enabled: idle && !!sketch,
            action: () => this.openSketch.emit('edit'),
          },
          {
            id: 'finish-sketch',
            label: 'Finish Sketch',
            icon: 'check',
            group: 'Sketch',
            tooltip: 'Validate and finish the current sketch in the Sketch workspace.',
            enabled: idle && !!sketch && sketch.edit_state !== 'finished',
            action: () => this.openSketch.emit('finish'),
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
            active: this.orthographic() === orthographic,
            action: () => {
              this.orthographic.set(orthographic);
              this.viewport()?.projection(orthographic);
            },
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
            enabled: idle && !!model?.drawing_id,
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

  private openFeatureEditor(kind: Operation) {
    this.chooseOperation(kind);
    this.featureEditorOpen.set(true);
    afterNextRender(() => this.featureEditor()?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeFeatureEditor() {
    this.featureEditorOpen.set(false);
    this.ribbon()?.focusActiveTab();
  }

  protected formatGridSpacing(value: number) {
    return Number(value.toPrecision(6)).toString();
  }

  ngOnInit() {
    const sketch = this.sketch();
    if (!sketch) return;
    const saved = this.storage.read<{ drawing_id: string; features: SolidFeature[] }>(
      solidHistoryKey,
    );
    if (saved?.drawing_id === sketch.drawing_id && Array.isArray(saved.features))
      this.features.set(saved.features);
    if (sketch.entities.length) this.inspect();
  }
  inspect() {
    const sketch = this.sketch();
    if (!sketch || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<GeometryInspection>('/api/v1/geometry/inspect', sketch)
      .pipe(
        trackLoading(this.loading, {
          scope: 'solid',
          type: 'profile-recognition',
          variant: 'wireframe',
          message: 'Recognizing closed profiles for 3D modeling…',
          blocking: true,
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (report) => {
          this.profiles.set(report.features.filter((part) => part.kind === 'plate_boundary'));
          this.profileId = this.profiles().at(0)?.id ?? '';
          this.circleId = this.circles().at(0)?.id ?? '';
          this.message.set(report.warnings.join(' '));
          this.busy.set(false);
          if (this.features().length) this.build(this.features());
        },
        error: (error) => this.onError(error, 'Could not read sketch profiles.'),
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
    if (this.busy()) return;
    const id = newId(),
      kind = this.operation;
    let feature: SolidFeature;
    if (kind === 'extrude') {
      if (!this.profileId || !this.depth || this.depth <= 0) {
        this.error.set('Choose a closed profile and enter a positive extrusion depth.');
        return;
      }
      feature = { id, kind, boundary_id: this.profileId, depth: this.depth, hole_ids: [] };
    } else if (kind === 'revolve') {
      if (!this.profileId) return;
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

  build(features: SolidFeature[], display_id?: string, save = false, added?: Operation) {
    const sketch = this.sketch();
    if (!sketch || !features.length || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<ModelResult>('/api/v1/solids/model', { sketch, features, display_id })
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
          () => this.stopWaiting('Stopped waiting for the model. Your last model is still open.'),
        ),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (model) => {
          this.display(model);
          this.features.set(features);
          this.baseId = model.display_id;
          this.toolId = features.find((item) => item.id !== this.baseId)?.id ?? '';
          if (save) this.persist();
        },
        error: (error) => this.onError(error, 'Could not build the solid.'),
      });
  }
  private display(result: ModelResult) {
    this.model.set(result);
    this.selection.set(null);
    this.edgeId = '';
    this.busy.set(false);
  }
  private persist() {
    if (this.scope !== this.storage.scope()) return;
    try {
      this.storage.write(solidHistoryKey, {
        drawing_id: this.sketch()?.drawing_id,
        features: this.features(),
      });
      this.message.set('');
    } catch {
      this.message.set('Feature history could not be saved in this browser.');
    }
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
      this.features.set([]);
      if (!this.fromProfile) this.operation = 'extrude';
      this.model.set(null);
      this.selection.set(null);
      this.persist();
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
    if (this.busy() || !this.model()?.drawing_id || !this.features().length) return;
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
}
