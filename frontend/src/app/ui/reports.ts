import { Component, computed, inject, output } from '@angular/core';
import { CadDraftService } from '../cad-draft.service';
import { downloadText } from '../core/download';
import { measurementLabels } from '../dxf/geometry-api';
import { GeometryStudyArchive, GeometryStudyReport } from '../dxf/geometry-study';

@Component({
  selector: 'engineering-reports',
  imports: [GeometryStudyReport],
  template: `
    <main>
      <h1>Reports</h1>
      @if (geometry.latest(); as report) {
        <section>
          <h2>2D tolerance study</h2>
          <p>
            {{ labels[report.measurement.recipe.kind] }} · drawing revision
            {{ report.measurement.drawing_revision }}
          </p>
          @if (matchesDrawing()) {
            <button type="button" (click)="showSource()">Show measurement in Sketch</button>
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
          <button type="button" (click)="openAnalysis.emit()">Open analysis</button>
          <button type="button" (click)="downloadCad()">Export JSON</button>
        </section>
      }
      @if (!geometry.latest() && !cad.draft()?.calculation) {
        <p>Completed geometry studies and CAD dimension stack results appear here.</p>
      }
    </main>
  `,
  styles: `
    main {
      padding: clamp(12px, 2vw, 26px);
    }
    section {
      max-width: 56rem;
      margin-block: 1rem;
      padding: 1rem;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
    }
    h2 {
      font-size: 1.05rem;
      margin-top: 0;
    }
    button {
      margin: 0.3rem 0.3rem 0 0;
    }
  `,
})
export class EngineeringReports {
  geometry = inject(GeometryStudyArchive);
  cad = inject(CadDraftService);
  labels = measurementLabels;
  openSketch = output<void>();
  openAnalysis = output<void>();
  matchesDrawing = computed(() => {
    const measurement = this.geometry.latest()?.measurement,
      current = this.cad.drawing()?.sketch;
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
    this.cad.highlight.set({ ids: measurement.entity_ids, annotation: null, measurement });
    this.openSketch.emit();
  }
  downloadCad() {
    const report = this.cad.draft()?.calculation;
    if (report)
      downloadText(JSON.stringify(report, null, 2), 't360-cad-analysis.json', 'application/json');
  }
}
