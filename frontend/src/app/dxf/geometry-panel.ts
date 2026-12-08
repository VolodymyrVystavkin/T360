import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NEVER, takeUntil } from 'rxjs';
import { trackLoading } from '../loading/loading-operation';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingService } from '../loading/loading.service';
import {
  BoundarySide,
  GeometryInspection,
  Measurement,
  MeasurementKind,
  MeasurementRecipe,
  SketchFeature,
  cadError,
  featureLabels,
  measurementLabels,
} from './geometry-api';
import { Entity, FeatureRole, Point, Sketch } from './model';
import { SketchEditSession } from './sketch-edit-session';

const radial = (item: Entity) => item.type === 'circle' || item.type === 'arc';
const vertexLabels = (item: Entity) =>
  item.points.map((_, index) => (radial(item) ? 'Center' : `Vertex ${index + 1}`));
const pointKinds = ['point_distance', 'horizontal', 'vertical'];

@Component({
  selector: 'sketch-geometry-panel',
  imports: [DecimalPipe, FormsModule, LoadingOverlay],
  templateUrl: './geometry-panel.html',
  styleUrl: './geometry-panel.scss',
})
export class GeometryPanel {
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  private readonly sessionEnded = inject(SketchEditSession, { optional: true })?.ended ?? NEVER;
  private readonly loading = inject(LoadingService);
  readonly visibleLoading = this.loading.visible('sketch-measurement');
  sketch = input.required<Sketch>();
  version = input.required<number>();
  selected = input.required<readonly string[]>();
  snapshot = input.required<() => Sketch>();
  editable = input(true);
  measurement = input<Measurement | null>(null);
  sourceSelected = output<string[]>();
  measured = output<Measurement>();
  study = output<void>();
  clear = output<void>();
  roleChanged = output<{ id: string; role: FeatureRole | null }>();
  labels = measurementLabels;
  algorithmLabel(algorithm: string) {
    if (algorithm === 'absolute-x-projection') return 'absolute local U projection';
    if (algorithm === 'analytic-y-extents') return 'analytic local V extents';
    return algorithm;
  }
  featureLabels = featureLabels;
  vertexLabels = vertexLabels;
  sides: BoundarySide[] = ['left', 'right', 'bottom', 'top'];
  inspected = signal<{ version: number; data: GeometryInspection } | null>(null);
  report = computed(() =>
    this.inspected()?.version === this.version() ? this.inspected()?.data : null,
  );
  profiles = computed(
    () => this.report()?.features.filter((f) => f.kind === 'plate_boundary') ?? [],
  );
  features = computed(() => this.report()?.features.filter((f) => f.kind !== 'unknown') ?? []);
  selection = computed(() =>
    this.selected().flatMap((id) => this.sketch().entities.find((e) => e.id === id) ?? []),
  );
  roles = computed<FeatureRole[]>(() => {
    const [item] = this.selection();
    if (!item || this.selection().length !== 1 || item.construction) return [];
    if (item.type === 'circle') return ['hole', 'reference', 'boundary'];
    return item.type === 'polyline' && item.closed ? ['reference', 'boundary'] : ['reference'];
  });
  options = computed<MeasurementKind[]>(() => {
    const selection = this.selection();
    const [one, two] = selection;
    if (!one) return [];
    const options: MeasurementKind[] = [];
    if (selection.length === 1) {
      if (one.type === 'circle') {
        if (this.profiles().some((p) => !p.entity_ids.includes(one.id)))
          options.push('boundary_clearance');
        options.push('diameter');
      }
      if (radial(one)) options.push('radius');
      if (one.points.length >= 2) options.push('point_distance', 'horizontal', 'vertical');
    } else if (selection.length === 2) {
      if (selection.every(radial)) options.push('center_distance', 'position_offset');
      if (selection.every((e) => e.type === 'circle')) options.push('circle_clearance');
      if (selection.every((e) => e.type === 'line')) options.push('line_clearance', 'angle');
      if (selection.some((e) => e.type === 'circle') && selection.some((e) => e.type === 'line'))
        options.push('circle_to_line');
      if (two) options.push('point_distance', 'horizontal', 'vertical');
    }
    if (selection.length <= 100) options.push('bounding_width', 'bounding_height');
    return options;
  });
  preferredKind = signal<MeasurementKind | null>(null);
  kind = computed(
    () => this.options().find((k) => k === this.preferredKind()) ?? this.options()[0],
  );
  boundaryId = signal('');
  profile = computed(() => {
    const eligible = this.profiles().filter((p) => !p.entity_ids.includes(this.selection()[0]?.id));
    if (eligible.length === 1) return eligible[0];
    return eligible.find((p) => p.id === this.boundaryId());
  });
  side: BoundarySide | '' = '';
  secondEntity = computed(() => this.selection().at(1) ?? this.selection()[0]);
  firstVertex = 0;
  secondVertex = 0;
  offsetX = 0;
  offsetY = 0;
  readonly busy = this.loading.pending('sketch-measurement');
  error = signal('');
  limit = signal(50);
  increaseLimit = (limit: number) => limit + 50;
  get showVertices() {
    return pointKinds.includes(this.kind());
  }
  canStudy(value: Measurement) {
    const sources = this.sketch().entities.filter((e) => value.recipe.entity_ids.includes(e.id));
    return (
      [
        'diameter',
        'radius',
        'center_distance',
        'circle_clearance',
        'boundary_clearance',
        'circle_to_line',
        'position_offset',
      ].includes(value.recipe.kind) &&
      sources.some((e) => e.type === 'circle') &&
      sources.every((e) => !e.construction && e.feature_role !== 'reference')
    );
  }
  featureName(feature: SketchFeature) {
    return `${featureLabels[feature.kind]} · ${feature.layer}`;
  }
  inspect() {
    if (this.busy()) return;
    const version = this.version();
    this.error.set('');
    this.http
      .post<GeometryInspection>('/api/v1/geometry/inspect', this.snapshot()())
      .pipe(
        trackLoading(this.loading, {
          scope: 'sketch-measurement',
          type: 'profile-recognition',
          variant: 'sketch',
          message: 'Recognizing profiles and features in the sketch…',
        }),
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (data) => {
          this.inspected.set({ version, data });
        },
        error: (error) => {
          this.error.set(cadError(error, 'Could not inspect the drawing.'));
        },
      });
  }
  run() {
    const kind = this.kind();
    if (this.busy() || !kind || (kind === 'boundary_clearance' && !this.profile())) return;
    const version = this.version();
    const entities = this.selection();
    const recipe: MeasurementRecipe = { kind, entity_ids: entities.map((e) => e.id) };
    if (kind === 'boundary_clearance') {
      recipe.boundary_id = this.profile()!.id;
      if (this.profile()?.axis_aligned && this.side) recipe.side = this.side;
    }
    if (kind === 'circle_to_line') {
      recipe.entity_ids = [
        entities.find((e) => e.type === 'circle')!.id,
        entities.find((e) => e.type === 'line')!.id,
      ];
    }
    if (kind === 'position_offset') recipe.datum_offset = [this.offsetX, this.offsetY] as Point;
    if (this.showVertices) {
      const [a, b = a] = entities;
      recipe.entity_ids = [a.id, b.id];
      recipe.point_indices = [
        this.firstVertex < a.points.length ? this.firstVertex : 0,
        this.secondVertex < b.points.length ? this.secondVertex : 0,
      ];
    }
    this.error.set('');
    this.http
      .post<Measurement>('/api/v1/geometry/measure', { sketch: this.snapshot()(), recipe })
      .pipe(
        trackLoading(this.loading, {
          scope: 'sketch-measurement',
          type: 'measurement',
          variant: 'sketch',
          message: 'Measuring the selected sketch geometry…',
        }),
        takeUntil(this.sessionEnded),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (measurement) => {
          if (version === this.version()) this.measured.emit(measurement);
        },
        error: (error) => {
          this.error.set(cadError(error, 'Could not measure the selected geometry.'));
        },
      });
  }
}
