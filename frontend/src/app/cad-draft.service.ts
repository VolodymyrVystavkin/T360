import { computed, Injectable, inject, linkedSignal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map } from 'rxjs';
import { AnalysisResult } from './analysis.service';
import { Sketch, Entity } from './dxf/model';
import type { Measurement } from './dxf/geometry-api';
import { WorkspaceStorage } from './core/workspace-storage';
import { CadDocumentStore } from './cad-document/store';
import type { CadAnalysisDrawingSource } from './cad-document/release-one';
import { xyWorkPlane, type WorkPlane } from './cad-document/work-plane';

export interface CadFeature {
  id: string; entity_ids: string[]; source_handle: string | null; drawing_id: string;
  revision: number; layer: string; entity_type: string; name: string; measurement: string;
  nominal: number; units: string | null; plus: number | null; minus: number | null;
  annotation_id: string | null; annotation_ids: string[]; displayed_value: string | null; source: 'geometry' | 'dimension';
  signature: string; status: string; geometry: Entity[];
}
export interface CadExtraction { drawing_id: string; revision: number; plane?: WorkPlane; units: string | null; features: CadFeature[]; warnings: string[] }
export interface CadRow { feature: CadFeature; selected: boolean; name: string; plus: number | null;
  minus: number | null; coefficient: number; reviewed: boolean; removed: boolean; changed: boolean }
export interface CadDraft { extraction: CadExtraction; rows: CadRow[]; relationship: string;
  calculation?: CadResult | null; confirmed: boolean; statistics: boolean; units: string; lower: number; upper: number; samples: number; seed: number }
export interface CadResult { drawing_id: string; revision: number; units: string; relationship: string; sources: unknown[]; result: Omit<AnalysisResult, 'rss' | 'monte_carlo'> & { rss: AnalysisResult['rss'] | null; monte_carlo: AnalysisResult['monte_carlo'] | null } }
@Injectable({ providedIn: 'root' })
export class CadDraftService {
  private http = inject(HttpClient);
  private storage = inject(WorkspaceStorage);
  private readonly source: CadAnalysisDrawingSource = inject(CadDocumentStore);
  readonly drawing = this.source.drawing;
  draft = linkedSignal(() => this.storage.read<CadDraft>('t360-cad-draft'));
  readonly analysisDrawing = computed(() => {
    const id = this.draft()?.extraction.drawing_id;
    return id ? this.getSketch(id) : this.drawing();
  });
  highlight = linkedSignal((): {
    sketchId: string; revision: number; ids: string[]; annotation: string | null; measurement?: Measurement;
  } | null => {
    this.storage.scope();
    return null;
  });
  private readonly draftStorageError = linkedSignal(() => { this.storage.scope(); return ''; });
  readonly storageError = computed(() => this.source.storageError() || this.draftStorageError());
  private write(key: string, value: unknown) {
    try { this.storage.write(key, value); this.draftStorageError.set(''); }
    catch { this.draftStorageError.set('Browser storage unavailable or full. Keep this tab open; reload persistence is unavailable.'); }
  }
  getSketch(id: string) { return this.source.getSketch(id); }

  stale() {
    const draft = this.draft(), sketch = this.analysisDrawing()?.sketch;
    return !!draft && (!sketch || draft.extraction.revision !== sketch.revision ||
      (draft.extraction.plane ?? xyWorkPlane) !== sketch.plane);
  }
  extract(sketch: Sketch) {
    return this.http.post<CadExtraction>('/api/v1/analysis/import-drawing', sketch).pipe(map((result) => {
      if (result.drawing_id !== sketch.drawing_id || result.revision !== sketch.revision) {
        throw new Error('Refresh the extraction from the current source sketch.');
      }
      return { ...result, plane: sketch.plane };
    }));
  }
  merge(extraction: CadExtraction) {
    extraction = structuredClone(extraction);
    const active = this.draft();
    const old = active?.extraction.drawing_id === extraction.drawing_id ? active :
      this.storage.read<CadDraft>(this.draftKey(extraction.drawing_id));
    const same = old?.extraction.drawing_id === extraction.drawing_id;
    const rows = extraction.features.map(feature => {
      const previous = same ? old?.rows.find(r => r.feature.id === feature.id) : undefined;
      if (previous) {
        const changed = previous.feature.signature !== feature.signature;
        const meaning = (f: CadFeature) => JSON.stringify([f.entity_ids, f.entity_type, f.measurement,
          f.units, f.geometry.map(e => e.type), f.plus, f.minus, f.displayed_value]);
        const sameMeaning = meaning(previous.feature) === meaning(feature);
        // Preserve user tolerances only while identity, measurement and specification meaning remain valid.
        return { ...previous, feature, changed: changed || previous.changed,
          reviewed: changed ? false : previous.reviewed,
          plus: sameMeaning ? previous.plus : feature.plus, minus: sameMeaning ? previous.minus : feature.minus };
      }
      return { feature, selected: false, name: feature.name.slice(0, 100), plus: feature.plus, minus: feature.minus,
        coefficient: 1, reviewed: false, removed: false, changed: false };
    });
    const missing = same ? old!.rows.filter(r => this.isGeometryFeature(r.feature) && !rows.some(n => n.feature.id === r.feature.id)) : [];
    for (const r of missing) rows.push({ ...r, selected: false, reviewed: false, changed: true,
      feature: { ...r.feature, status: 'Invalid: source reference missing' } });
    const draft: CadDraft = { extraction, rows, relationship: same ? old!.relationship : '',
      confirmed: false, statistics: same ? old!.statistics : false, units: same ? old!.units : extraction.units || 'mm',
      lower: same ? old!.lower : -1, upper: same ? old!.upper : 1,
      samples: same ? old!.samples : 10000, seed: same ? old!.seed : 42 };
    this.draft.set(draft); this.save();
  }
  isGeometryFeature(feature: CadFeature) { return feature.geometry.length > 0 && feature.geometry.every(e => e.layer === 'Geometry' && !e.construction); }
  selectedRows() { return this.draft()?.rows.filter(r => r.selected && !r.removed && this.isGeometryFeature(r.feature)) || []; }
  relationship() {
    const rows = this.selectedRows();
    return rows.length ? 'Stack = ' + rows.map(r => `(${r.coefficient} × ${r.name})`).join(' + ') : 'Select features or calculate all features with specified tolerances.';
  }
  selectSpecified() {
    const d = this.draft();
    if (!d) return;
    for (const row of d.rows) row.selected = !row.removed && this.isGeometryFeature(row.feature) && !row.feature.status.startsWith('Invalid') &&
      row.feature.units !== 'deg' && row.plus !== null && row.minus !== null &&
      Number.isFinite(row.plus) && Number.isFinite(row.minus) && row.plus >= 0 && row.minus >= 0;
    this.save();
  }
  private draftKey(id: string) { return 't360-cad-draft:' + id; }

  save() {
    const draft = this.draft();
    if (draft) this.write(this.draftKey(draft.extraction.drawing_id), draft);
    this.write('t360-cad-draft', draft);
  }
  calculationInput() {
    const d = this.draft()!;
    return {
      sketch: this.analysisDrawing()!.sketch, revision: d.extraction.revision, units: d.units,
      relationship: this.relationship(), automatic_relationship: true, statistics: d.statistics,
      terms: this.selectedRows().map(r => ({ feature_id: r.feature.id,
        signature: r.feature.signature, name: r.name, plus: r.plus, minus: r.minus,
        coefficient: r.coefficient, reviewed: r.reviewed })),
      lower_spec: d.lower, upper_spec: d.upper, samples: d.samples, seed: d.seed,
    };
  }
  calculate(input = this.calculationInput()) {
    return this.http.post<CadResult>('/api/v1/analysis/calculate', input);
  }
}
