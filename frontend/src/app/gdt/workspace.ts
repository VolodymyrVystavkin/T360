import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { CadDraftService } from '../cad-draft.service';
import { CadDocumentStore } from '../cad-document/store';
import { downloadText } from '../core/download';
import { newId } from '../core/id';
import { annotationText } from '../dxf/annotations';
import { cadError } from '../dxf/geometry-api';
import { LoadingOverlay } from '../loading/loading-overlay';
import { LoadingService } from '../loading/loading.service';
import { UiState } from '../ui/state';
import {
  AnnotationReport,
  Characteristic,
  Designation,
  EngineeringAnnotation,
  characteristics,
} from './model';

@Component({
  selector: 'annotation-workspace',
  imports: [FormsModule, LoadingOverlay, UiState],
  templateUrl: './workspace.html',
  styleUrl: './workspace.scss',
})
export class AnnotationWorkspace {
  cad = inject(CadDraftService);
  private http = inject(HttpClient);
  private destroy = inject(DestroyRef);
  private readonly documents = inject(CadDocumentStore);
  readonly annotationLoading = inject(LoadingService).visible('annotations');
  openSketch = output<string | undefined>();
  readonly sketches = this.documents.sketches;
  private readonly selection = signal<string | null>(null);
  readonly sketchId = computed(() => this.selection() ?? this.documents.document()?.active_sketch_id ?? '');
  readonly source = computed(() => this.documents.getSketch(this.sketchId()));
  sketch = computed(() => this.source()?.sketch);
  records = computed(() => this.sketch()?.gdt ?? []);
  entities = computed(
    () =>
      this.sketch()?.entities.filter((e) => !e.construction && e.feature_role !== 'reference') ??
      [],
  );
  datums = computed(() => this.records().filter((item) => item.kind === 'datum'));
  frames = computed(() => this.records().filter((item) => item.kind === 'datum_frame'));
  canEdit = computed(() => this.sketch()?.edit_state === 'editing');
  types = characteristics;
  kinds = Object.keys(characteristics) as Characteristic[];
  annotationText = annotationText;
  kind: EngineeringAnnotation['kind'] = 'datum';
  entity = '';
  datumLabel = '';
  frameName = '';
  precedence = ['', '', ''];
  characteristic: Characteristic = 'position';
  tolerance: number | null = null;
  zone: 'linear' | 'diametrical' = 'linear';
  modifier: '' | 'MMC' | 'LMC' = '';
  frameId = '';
  annotationId = '';
  designation: Designation = 'basic';
  get formControl() {
    return ['flatness', 'straightness', 'circularity'].includes(this.characteristic);
  }
  get canUseDiameter() {
    return ['position', 'straightness', 'parallelism', 'perpendicularity'].includes(
      this.characteristic,
    );
  }
  get canUseModifier() {
    return (
      this.characteristic === 'position' &&
      this.zone === 'diametrical' &&
      this.entities().find((e) => e.id === this.entity)?.type === 'circle'
    );
  }
  busy = signal(false);
  error = signal('');
  report = signal<AnnotationReport | null>(null);
  editing = signal('');

  chooseSketch(id: string) {
    if (this.busy() || !this.documents.getSketch(id) || id === this.sketchId()) return;
    this.selection.set(id);
    this.editing.set('');
    this.error.set('');
    this.report.set(null);
    this.entity = this.annotationId = this.frameId = this.datumLabel = this.frameName = '';
    this.precedence = ['', '', ''];
  }

  describe(record: EngineeringAnnotation) {
    if (record.kind === 'datum') return 'Datum ' + record.label;
    if (record.kind === 'datum_frame')
      return (
        record.name +
        ' · ' +
        record.datum_ids
          .map((id) => this.datums().find((item) => item.id === id)?.label ?? '?')
          .join(' | ')
      );
    if (record.kind === 'feature_control')
      return (
        characteristics[record.characteristic][0] +
        ' · ' +
        (record.zone === 'diametrical' ? 'Ø' : '') +
        record.tolerance +
        ' ' +
        (this.sketch()?.units ?? '') +
        (record.modifier ? ' · ' + record.modifier : '')
      );
    return record.designation === 'basic' ? 'Basic dimension' : 'Reference dimension';
  }
  chooseKind(kind: EngineeringAnnotation['kind']) {
    this.kind = kind;
    this.editing.set('');
  }
  edit(record: EngineeringAnnotation) {
    this.kind = record.kind;
    this.editing.set(record.id);
    if (record.kind === 'datum') {
      this.entity = record.entity_id;
      this.datumLabel = record.label;
    } else if (record.kind === 'datum_frame') {
      this.frameName = record.name;
      this.precedence = [
        record.datum_ids[0] ?? '',
        record.datum_ids[1] ?? '',
        record.datum_ids[2] ?? '',
      ];
    } else if (record.kind === 'feature_control') {
      this.entity = record.entity_id;
      this.characteristic = record.characteristic;
      this.tolerance = record.tolerance;
      this.zone = record.zone;
      this.modifier = record.modifier ?? '';
      this.frameId = record.datum_frame_id ?? '';
    } else {
      this.annotationId = record.annotation_id;
      this.designation = record.designation;
    }
  }
  save() {
    if (this.busy() || !this.canEdit()) return;
    const id = this.editing() || newId(),
      kind = this.kind;
    let record: EngineeringAnnotation;
    if (kind === 'datum') {
      record = { id, kind, label: this.datumLabel.trim().toUpperCase(), entity_id: this.entity };
    } else if (kind === 'datum_frame') {
      if (!this.precedence[0] || (!this.precedence[1] && this.precedence[2])) {
        this.error.set('Choose datums in priority order, starting with the primary datum.');
        return;
      }
      record = {
        id,
        kind,
        name: this.frameName.trim(),
        datum_ids: this.precedence.filter(Boolean),
      };
    } else if (kind === 'feature_control') {
      if (this.tolerance === null) return;
      record = {
        id,
        kind,
        entity_id: this.entity,
        characteristic: this.characteristic,
        tolerance: this.tolerance,
        zone: this.canUseDiameter ? this.zone : 'linear',
        modifier: this.canUseModifier ? this.modifier || null : null,
        datum_frame_id: this.formControl ? null : this.frameId || null,
      };
    } else {
      record = { id, kind, annotation_id: this.annotationId, designation: this.designation };
    }
    this.validate(
      this.editing()
        ? this.records().map((item) => (item.id === id ? record : item))
        : [...this.records(), record],
      true,
    );
  }
  remove(id: string) {
    this.validate(
      this.records().filter((item) => item.id !== id),
      true,
    );
  }
  validate(records = this.records(), persist = false) {
    const sketch = this.sketch();
    if (!sketch || this.busy() || (persist && !this.canEdit())) return;
    const version = this.documents.snapshot();
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<AnnotationReport>('/api/v1/annotations/validate', {
        sketch,
        gdt: records,
      })
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false)))
      .subscribe({
        next: (report) => {
          if (!this.documents.hasCurrentContent(version) || sketch.drawing_id !== this.sketchId()) return;
          if (persist) {
            if (!this.documents.editSketchById(sketch.drawing_id, (draft) => { draft.gdt = report.annotations; }, version)) return;
            this.editing.set('');
            this.report.set({ ...report, revision: this.sketch()!.revision });
          } else this.report.set(report);
        },
        error: (error) => {
          this.error.set(cadError(error, 'Could not validate engineering annotations.'));
        },
      });
  }
  showSource(record: EngineeringAnnotation) {
    const sketch = this.sketch();
    if (!sketch || !this.records().includes(record)) return;
    const annotation =
      record.kind === 'dimension_designation'
        ? this.sketch()?.annotations.find((a) => a.id === record.annotation_id)
        : undefined;
    const ids =
      record.kind === 'datum' || record.kind === 'feature_control'
        ? [record.entity_id]
        : record.kind === 'datum_frame'
          ? this.datums()
              .filter((d) => record.datum_ids.includes(d.id))
              .map((d) => d.entity_id)
          : (annotation?.refs ?? []);
    this.cad.highlight.set({ sketchId: sketch.drawing_id, revision: sketch.revision, ids, annotation: annotation?.id ?? null });
    this.openSketch.emit(sketch.drawing_id);
  }
  export() {
    const report = this.report();
    if (report)
      downloadText(JSON.stringify(report, null, 2), 't360-annotations.json', 'application/json');
  }
}
