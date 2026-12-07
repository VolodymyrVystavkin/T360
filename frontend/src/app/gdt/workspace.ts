import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, linkedSignal, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Subject, finalize, takeUntil } from 'rxjs';
import { CadDraftService } from '../cad-draft.service';
import { CadDocumentStore, sameJsonValue, type CadDocumentVersion } from '../cad-document/store';
import { downloadText } from '../core/download';
import { newId } from '../core/id';
import { WorkspaceStorage } from '../core/workspace-storage';
import { annotationText } from '../dxf/annotations';
import { cadError } from '../dxf/geometry-api';
import type { Sketch } from '../dxf/model';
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

interface AnnotationEdit {
  base: CadDocumentVersion;
  sketch: Sketch;
  records: EngineeringAnnotation[];
}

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
  private readonly scope = inject(WorkspaceStorage).scope;
  private readonly cancelValidation = new Subject<void>();
  readonly annotationLoading = inject(LoadingService).visible('annotations');
  openSketch = output<string | undefined>();
  readonly sketches = this.documents.sketches;
  private readonly selection = linkedSignal((): string | null => { this.scope(); return null; });
  private readonly transaction = linkedSignal((): AnnotationEdit | null => { this.scope(); return null; });
  readonly sketchId = computed(() => this.selection() ?? this.documents.document()?.active_sketch_id ?? '');
  readonly source = computed(() => this.documents.getSketch(this.sketchId()));
  sketch = computed(() => this.source()?.sketch);
  readonly annotationEditOpen = computed(() => !!this.transaction());
  readonly records = computed(() => this.transaction()?.records ?? this.sketch()?.gdt ?? []);
  entities = computed(
    () =>
      this.sketch()?.entities.filter((e) => !e.construction && e.feature_role !== 'reference') ??
      [],
  );
  datums = computed(() => this.records().filter((item) => item.kind === 'datum'));
  frames = computed(() => this.records().filter((item) => item.kind === 'datum_frame'));
  readonly canEdit = computed(() => {
    const edit = this.transaction();
    return !!edit && edit.sketch === this.sketch() && this.documents.hasCurrentContent(edit.base);
  });
  readonly hasAnnotationChanges = computed(() => {
    const edit = this.transaction();
    return !!edit && !sameJsonValue(edit.records, edit.sketch.gdt ?? []);
  });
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
  notice = signal('');
  private readonly validation = signal<AnnotationReport | null>(null);
  report = computed(() => {
    const sketch = this.sketch();
    const report = this.validation();
    return sketch && report && report.drawing_id === sketch.drawing_id && report.revision === sketch.revision ? report : null;
  });
  editing = signal('');

  chooseSketch(id: string) {
    if (this.annotationEditOpen() || this.busy() || !this.documents.getSketch(id) || id === this.sketchId()) return;
    this.selection.set(id);
    this.validation.set(null);
    this.error.set('');
    this.notice.set('');
    this.resetForm();
  }

  beginAnnotations() {
    const sketch = this.sketch();
    if (!sketch?.entities.length || this.busy() || this.annotationEditOpen()) return;
    this.selection.set(sketch.drawing_id);
    this.transaction.set({ base: this.documents.snapshot(), sketch, records: sketch.gdt ?? [] });
    this.validation.set(null);
    this.error.set('');
    this.notice.set('');
    this.resetForm();
  }

  applyAnnotations() {
    const edit = this.transaction();
    if (!edit || !this.canEdit() || this.busy() || this.editing() || !this.hasAnnotationChanges()) return;
    const report = this.report();
    try {
      const applied = this.documents.editSketchById(edit.sketch.drawing_id, (sketch) => {
        sketch.gdt = structuredClone(edit.records);
      }, edit.base);
      if (!applied) return;
      this.transaction.set(null);
      this.resetForm();
      if (report) this.validation.set({ ...report, revision: this.sketch()!.revision });
      this.error.set('');
      this.notice.set('Annotations applied to the working part. Use Save Project to keep them in the saved project.');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Could not apply the annotations.');
    }
  }

  cancelAnnotations() {
    this.cancelValidation.next();
    this.transaction.set(null);
    this.validation.set(null);
    this.error.set('');
    this.notice.set('Annotation edits canceled.');
    this.resetForm();
  }

  private resetForm(kind: EngineeringAnnotation['kind'] = 'datum') {
    this.kind = kind;
    this.editing.set('');
    this.entity = this.annotationId = this.frameId = this.datumLabel = this.frameName = '';
    this.precedence = ['', '', ''];
    this.characteristic = 'position';
    this.tolerance = null;
    this.zone = 'linear';
    this.modifier = '';
    this.designation = 'basic';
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
    this.resetForm(kind);
  }
  cancelRecordEdit() {
    this.resetForm(this.kind);
    this.error.set('');
  }
  edit(record: EngineeringAnnotation) {
    if (!this.canEdit() || this.busy() || !this.records().includes(record)) return;
    this.error.set('');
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
    if (!this.canEdit() || this.busy() || !this.records().some((record) => record.id === id)) return;
    this.validate(
      this.records().filter((item) => item.id !== id),
      true,
    );
  }
  validate(records = this.records(), stage = false) {
    const edit = this.transaction();
    const sketch = edit?.sketch ?? this.sketch();
    if (!sketch || this.busy() || ((stage || edit) && !this.canEdit())) return;
    const version = edit?.base ?? this.documents.snapshot();
    const isCurrent = () => this.transaction() === edit && this.sketch() === sketch &&
      this.documents.hasCurrentContent(version);
    this.busy.set(true);
    this.error.set('');
    this.http
      .post<AnnotationReport>('/api/v1/annotations/validate', {
        sketch,
        gdt: records,
      })
      .pipe(takeUntil(this.cancelValidation), takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false)))
      .subscribe({
        next: (report) => {
          if (!isCurrent()) return;
          if (report.drawing_id !== sketch.drawing_id || report.revision !== sketch.revision ||
              !sameJsonValue(records, report.annotations)) {
            this.error.set('Validation returned different annotation data. Try validating the current sketch again.');
            return;
          }
          if (stage && edit) {
            this.transaction.set({ ...edit, records: report.annotations });
            this.resetForm(this.kind);
          }
          this.validation.set(report);
        },
        error: (error) => {
          if (isCurrent()) this.error.set(cadError(error, 'Could not validate engineering annotations.'));
        },
      });
  }
  showSource(record: EngineeringAnnotation) {
    const sketch = this.sketch();
    if (!sketch || this.annotationEditOpen() || !this.records().includes(record)) return;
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
