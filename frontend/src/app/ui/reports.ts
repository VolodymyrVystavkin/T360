import { Component, computed, inject, output } from '@angular/core';
import { CadDraftService } from '../cad-draft.service';
import { downloadText } from '../core/download';
import { measurementLabels } from '../dxf/geometry-api';
import { GeometryStudyArchive, GeometryStudyReport } from '../dxf/geometry-study';
import { UiState } from './state';

@Component({
  selector: 'engineering-reports',
  imports: [GeometryStudyReport, UiState],
  template: `
    <main>
      <h1>Reports</h1>
      @if (geometry.latest(); as report) {
        <section>
          <h2>2D tolerance study</h2>
          <p>
            {{ labels[report.measurement.recipe.kind] }} · {{ geometrySource()?.name || 'Source sketch' }} · revision
            {{ report.measurement.drawing_revision }}
          </p>
          @if (matchesDrawing()) {
            <button class="ui-button" type="button" (click)="showSource()">Show measurement in Sketch</button>
          } @else {
            <p>The report references an earlier or different drawing.</p>
          }
          <geometry-study-result [result]="report" />
        </section>
      }
      @if (cad.draft()?.calculation; as calculation) {
        <section>
          <h2>CAD dimension stack</h2>
          <p>
            {{ calculation.relationship }} · revision {{ calculation.revision }} ·
            {{ calculation.units }}
          </p>
          <div class="actions">
            <button class="ui-button" type="button" (click)="openAnalysis.emit()">Open analysis</button>
            <button class="ui-button" type="button" (click)="downloadCad()">Export JSON</button>
          </div>
        </section>
      }
      @if (!geometry.latest() && !cad.draft()?.calculation) {
        <ui-state
          icon="analysis"
          title="No reports yet"
          text="Run a geometry study in Sketch or calculate a CAD dimension stack to generate a report."
        >
          <div class="actions">
            <button class="ui-button" type="button" (click)="openSketch.emit(undefined)">Open Sketch</button>
            <button class="ui-button" type="button" (click)="openAnalysis.emit()">Open tolerance analysis</button>
          </div>
        </ui-state>
      }
    </main>
  `,
  styles: `
    main {
      padding: var(--space-6);
    }
    h1 {
      margin: 0 0 var(--space-4);
    }
    section {
      max-width: 56rem;
      margin-block: var(--space-4);
      padding: var(--space-4);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
    }
    h2 {
      font-size: 1.05rem;
      margin-top: 0;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      margin-block-start: var(--space-3);
    }
    @media (max-width: 740px) {
      main { padding: var(--space-4); }
    }
  `,
})
export class EngineeringReports {
  geometry = inject(GeometryStudyArchive);
  cad = inject(CadDraftService);
  labels = measurementLabels;
  openSketch = output<string | undefined>();
  openAnalysis = output<void>();
  geometrySource = computed(() => {
    const measurement = this.geometry.latest()?.measurement;
    return measurement ? this.cad.getSketch(measurement.drawing_id) : undefined;
  });
  matchesDrawing = computed(() => {
    const measurement = this.geometry.latest()?.measurement,
      current = this.geometrySource()?.sketch;
    return (
      !!measurement &&
      !!current &&
      measurement.drawing_id === current.drawing_id &&
      measurement.drawing_revision === current.revision
    );
  });
  showSource() {
    const measurement = this.geometry.latest()?.measurement;
    if (!measurement || !this.matchesDrawing()) return;
    this.cad.highlight.set({ sketchId: measurement.drawing_id, revision: measurement.drawing_revision,
      ids: measurement.entity_ids, annotation: null, measurement });
    this.openSketch.emit(measurement.drawing_id);
  }
  downloadCad() {
    const report = this.cad.draft()?.calculation;
    if (report)
      downloadText(JSON.stringify(report, null, 2), 't360-cad-analysis.json', 'application/json');
  }
}
