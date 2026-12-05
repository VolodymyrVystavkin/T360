import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, Injectable, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { NEVER, takeUntil } from 'rxjs';
import { csv, downloadText } from '../core/download';
import { StudyDrafts, WorkspaceStorage } from '../core/workspace-storage';
import { trackLoading } from '../loading/loading-operation';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingService } from '../loading/loading.service';
import { Measurement, cadError, measurementLabels } from './geometry-api';
import { Sketch } from './model';
import { SketchEditSession } from './sketch-edit-session';

export type Distribution =
  | { kind: 'uniform'; minimum: number; maximum: number }
  | { kind: 'normal'; mean: number; standard_deviation: number };
type Parameter = 'center_x' | 'center_y' | 'diameter';
interface Variation {
  entity_id: string;
  parameter: Parameter;
  distribution: Distribution;
}
export interface GeometryStudyResult {
  measurement: Measurement;
  variations: Variation[];
  correlation: number[][] | null;
  lower_spec: number | null;
  upper_spec: number | null;
  reject_interference: boolean;
  samples: number;
  seed: number;
  valid: number;
  invalid: number;
  interfering: number;
  out_of_spec: number;
  accepted: number;
  yield_percent: number | null;
  distribution: {
    minimum: number;
    maximum: number;
    mean: number;
    p025: number;
    median: number;
    p975: number;
  } | null;
  warnings: string[];
}
interface VariationInput {
  entity_id: string;
  parameter: Parameter;
  enabled: boolean;
  distribution: Distribution['kind'];
  first: number | null;
  second: number | null;
}

@Injectable({ providedIn: 'root' })
export class GeometryStudyArchive {
  private storage = inject(WorkspaceStorage);
  latest = linkedSignal(() => this.read());

  private read(): GeometryStudyResult | null {
    const data = this.storage.read<GeometryStudyResult>('t360-geometry-study');
    return data?.measurement && Array.isArray(data.variations) ? data : null;
  }

  record(result: GeometryStudyResult) {
    this.latest.set(result);
    try {
      this.storage.write('t360-geometry-study', result);
    } catch {
      return false;
    }
    return true;
  }
}

@Component({
  selector: 'geometry-study-result',
  imports: [DecimalPipe],
  template: `
    @let data = result();
    <dl>
      <dt>Nominal</dt>
      <dd>{{ data.measurement.value | number: '1.0-6' }} {{ data.measurement.units }}</dd>
      <dt>Yield</dt>
      <dd>
        {{
          data.yield_percent === null ? 'Unavailable' : (data.yield_percent | number: '1.1-3') + '%'
        }}
      </dd>
      <dt>Accepted / valid</dt>
      <dd>{{ data.accepted | number }} / {{ data.valid | number }}</dd>
      <dt>Invalid geometry</dt>
      <dd>{{ data.invalid | number }}</dd>
      <dt>Interfering</dt>
      <dd>{{ data.interfering | number }}</dd>
      <dt>Outside specification</dt>
      <dd>{{ data.out_of_spec | number }}</dd>
      <dt>Random seed</dt>
      <dd>{{ data.seed }}</dd>
      @if (data.distribution; as distribution) {
        <dt>Central 95% of samples</dt>
        <dd>
          {{ distribution.p025 | number: '1.0-5' }} to {{ distribution.p975 | number: '1.0-5' }}
          {{ data.measurement.units }}
        </dd>
      }
    </dl>
    @for (warning of data.warnings; track warning) {
      <p class="hint">{{ warning }}</p>
    }
    <div class="actions">
      <button type="button" (click)="exportCsv()">Export CSV</button>
      <button type="button" (click)="exportJson()">Export JSON</button>
    </div>
  `,
  styleUrl: './geometry-study.scss',
})
export class GeometryStudyReport {
  result = input.required<GeometryStudyResult>();
  exportJson() {
    downloadText(
      JSON.stringify(this.result(), null, 2),
      't360-geometry-study.json',
      'application/json',
    );
  }
  exportCsv() {
    const data = this.result(),
      measured = data.measurement;
    downloadText(
      csv([
        ['Metric', 'Value', 'Unit'],
        ['Measurement', measurementLabels[measured.recipe.kind]],
        ['Measurement ID', measured.id],
        ['Algorithm', measured.algorithm],
        ['Drawing', measured.drawing_id],
        ['Revision', measured.drawing_revision],
        ['Geometry sources', measured.entity_ids.join(' | ')],
        ['Recipe', JSON.stringify(measured.recipe)],
        ['Witness points', JSON.stringify(measured.path)],
        ['Nominal', measured.value, measured.units],
        ['Lower specification', data.lower_spec, measured.units],
        ['Upper specification', data.upper_spec, measured.units],
        ['Reject interference', String(data.reject_interference)],
        ['Variations', JSON.stringify(data.variations)],
        ['Correlation', JSON.stringify(data.correlation)],
        ['Seed', data.seed],
        ['Samples', data.samples],
        ['Yield', data.yield_percent, '%'],
        ['Accepted', data.accepted],
        ['Valid', data.valid],
        ['Invalid', data.invalid],
        ['Interfering', data.interfering],
        ['Outside specification', data.out_of_spec],
        ['Warnings', data.warnings.join(' | ')],
        ...Object.entries(data.distribution ?? {}).map(([name, value]) => [
          name,
          value,
          measured.units,
        ]),
      ]),
      't360-geometry-study.csv',
      'text/csv',
    );
  }
}

@Component({
  selector: 'geometry-study',
  imports: [FormsModule, DecimalPipe, GeometryStudyReport, LoadingOverlay],
  templateUrl: './geometry-study.html',
  styleUrl: './geometry-study.scss',
})
export class GeometryStudy {
  private studyDrafts = inject(StudyDrafts);
  private storage = inject(WorkspaceStorage);
  private scope = this.storage.scope();
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  private readonly loading = inject(LoadingService);
  readonly visibleLoading = this.loading.visible('geometry-study');
  private archive = inject(GeometryStudyArchive);
  private readonly editSession = inject(SketchEditSession, { optional: true });
  snapshot = input.required<() => Sketch>();
  measurement = input.required<Measurement>();
  sketch = input.required<Sketch>();
  sources = computed(() =>
    this.sketch().entities.filter(
      (e) =>
        e.type === 'circle' &&
        !e.construction &&
        e.feature_role !== 'reference' &&
        this.measurement().recipe.entity_ids.includes(e.id),
    ),
  );
  rows = computed<VariationInput[]>(() => {
    const kind = this.measurement().recipe.kind;
    const parameters: Parameter[] =
      kind === 'diameter' || kind === 'radius'
        ? ['diameter']
        : kind === 'center_distance' || kind === 'position_offset'
          ? ['center_x', 'center_y']
          : ['center_x', 'center_y', 'diameter'];
    return this.sources().flatMap((source, i) =>
      parameters.map((parameter, j) => ({
        entity_id: source.id,
        parameter,
        enabled: i === 0 && j === 0,
        distribution: 'uniform',
        first: null,
        second: null,
      })),
    );
  });
  labels: Record<Parameter, string> = {
    center_x: 'Center X',
    center_y: 'Center Y',
    diameter: 'Diameter',
  };
  measurementLabels = measurementLabels;
  pairedNormal(rows: VariationInput[]) {
    return (
      rows.filter((row) => row.enabled).length === 2 &&
      rows.filter((row) => row.enabled).every((row) => row.distribution === 'normal')
    );
  }
  lower: number | null = null;
  upper: number | null = null;
  rho: number | null = null;
  rejectInterference = true;
  samples = 10000;
  seed = 42;
  readonly busy = this.loading.pending('geometry-study');
  result = signal<GeometryStudyResult | null>(null);
  error = signal('');
  storageNotice = signal('');

  invalidate() {
    this.result.set(null);
    this.error.set('');
    this.storageNotice.set('');
  }

  run() {
    if (this.busy()) return;
    this.invalidate();
    const rows = this.rows().filter((row) => row.enabled);
    if (!rows.length || rows.some(({ first, second }) => first === null || second === null)) {
      this.error.set('Enter both parameters for each enabled variation.');
      return;
    }
    const variations: Variation[] = rows.map(
      ({ entity_id, parameter, distribution, first, second }) => ({
        entity_id,
        parameter,
        distribution:
          distribution === 'uniform'
            ? { kind: 'uniform', minimum: first!, maximum: second! }
            : { kind: 'normal', mean: first!, standard_deviation: second! },
      }),
    );
    const correlation =
      this.pairedNormal(rows) && this.rho !== null
        ? [
            [1, this.rho],
            [this.rho, 1],
          ]
        : null;
    const input = {
        sketch: structuredClone(this.snapshot()()),
        recipe: this.measurement().recipe,
        variations,
        correlation,
        lower_spec: this.lower,
        upper_spec: this.upper,
        reject_interference: this.rejectInterference,
        samples: this.samples,
        seed: this.seed,
    };
    const committedSource = this.editSession?.matchesCommitted() !== false;
    this.http
      .post<GeometryStudyResult>('/api/v1/geometry/study', input)
      .pipe(
        trackLoading(
          this.loading,
          {
            scope: 'geometry-study',
            type: 'monte-carlo',
            variant: 'analysis',
            message: 'Running Monte Carlo on the measured geometry…',
            blocking: true,
          },
          () => {
            this.storageNotice.set('Stopped waiting for the geometry study.');
          },
        ),
        takeUntil(this.editSession?.ended ?? NEVER),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (result) => {
          if (this.scope !== this.storage.scope()) return;
          this.result.set(result);
          if (!committedSource || this.editSession?.matchesCommitted() === false) {
            this.storageNotice.set('Export the result to keep this draft study.');
            return;
          }
          this.studyDrafts.record({ kind: 'geometry', name: 'Geometry tolerance study', input });
          if (!this.archive.record(result))
            this.storageNotice.set('Report available until this browser session ends.');
        },
        error: (error) => {
          this.error.set(cadError(error, 'Could not run the geometry study.'));
        },
      });
  }
}
