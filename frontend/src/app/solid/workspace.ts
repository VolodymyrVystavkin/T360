import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { CadDraftService } from '../cad-draft.service';
import { ProjectWorkspace, solidHistoryKey } from '../accounts/projects';
import { errorMessage } from '../accounts/session';
import { WorkspaceStorage } from '../core/workspace-storage';
import { newId } from '../core/id';
import { GeometryInspection, SketchFeature, cadError } from '../dxf/geometry-api';
import { Point } from '../dxf/model';
import { ModelResult, Operation, Pick, PickMode, SolidFeature, operations } from './model';
import { SolidViewport } from './viewport';

const projectOperations: Operation[] = ['extrude', 'revolve'];
const booleanOperations: Operation[] = ['union', 'subtract', 'intersect'];

@Component({
  selector: 'solid-workspace',
  imports: [FormsModule, DecimalPipe, SolidViewport],
  templateUrl: './workspace.html',
  styleUrl: './workspace.scss',
})
export class SolidWorkspace implements OnInit {
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  private cad = inject(CadDraftService);
  private storage = inject(WorkspaceStorage);
  private scope = this.storage.scope();
  readonly project = inject(ProjectWorkspace);
  sketch = computed(() => this.cad.drawing()?.sketch);
  openSketch = output<void>();
  get cadLabel() {
    return this.cad.drawing()?.name ?? 'No active sketch';
  }
  features = signal<SolidFeature[]>([]);
  profiles = signal<SketchFeature[]>([]);
  model = signal<ModelResult | null>(null);
  busy = signal(false);
  error = signal('');
  message = signal('');
  mode: PickMode = 'solid';
  selection = signal<Pick | null>(null);
  orthographic = false;
  operation: Operation = 'extrude';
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

  ngOnInit() {
    const sketch = this.sketch();
    if (!sketch) return;
    const saved = this.storage.read<{ drawing_id: string; features: SolidFeature[] }>(solidHistoryKey);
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
      .pipe(takeUntilDestroyed(this.destroy))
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
      this.mode = 'edge';
      this.baseId = this.body()?.id ?? '';
      this.edgeId = this.selectedEdge()?.id ?? '';
    }
  }
  selectMode(mode: PickMode) {
    this.mode = mode;
    this.selection.set(null);
  }
  pick(pick: Pick | null) {
    this.selection.set(pick);
    if (this.mode === 'edge') this.edgeId = pick?.id ?? '';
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
    this.build([...this.features(), feature], feature.id, true);
  }

  build(features: SolidFeature[], display_id?: string, save = false) {
    const sketch = this.sketch();
    if (!sketch || !features.length || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<ModelResult>('/api/v1/solids/model', { sketch, features, display_id })
      .pipe(takeUntilDestroyed(this.destroy))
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
      this.storage.write(solidHistoryKey, { drawing_id: this.sketch()?.drawing_id, features: this.features() });
      this.message.set('');
    } catch {
      this.message.set('Feature history could not be saved in this browser.');
    }
  }
  async saveProject() {
    this.error.set('');
    try {
      await this.project.save();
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
      .pipe(takeUntilDestroyed(this.destroy))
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
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (blob) => {
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 't360-model.step';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
          this.busy.set(false);
        },
        error: (error) => this.onError(error, 'Could not write the STEP file.'),
      });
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
