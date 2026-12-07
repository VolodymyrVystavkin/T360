import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, type TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CadDocumentStore } from '../cad-document/store';
import { WorkspaceStorage } from '../core/workspace-storage';
import { emptySketch, newEntity } from '../dxf/model';
import { AnnotationWorkspace } from './workspace';

const endpoint = '/api/v1/annotations/validate';

function response(request: TestRequest) {
  const { sketch, gdt } = request.request.body;
  return { drawing_id: sketch.drawing_id, revision: sketch.revision, annotations: gdt,
    layer: 'ASME Y14.5', checks: ['Entity and dimension links'], unsupported_checks: [] };
}

function setup() {
  TestBed.configureTestingModule({
    imports: [AnnotationWorkspace], providers: [provideHttpClient(), provideHttpClientTesting()],
  });
  const storage = TestBed.inject(WorkspaceStorage);
  storage.useAccount('annotator');
  storage.useProject('part');
  const documents = TestBed.inject(CadDocumentStore);
  const first = { ...emptySketch(), drawing_id: 'first', edit_state: 'finished' as const, revision: 7,
    entities: [{ ...newEntity('circle', [[10, 10]], 5), id: 'edge' }] };
  const second = { ...first, drawing_id: 'second', revision: 3, entities: [
    { ...first.entities[0], points: [[20, 20] as [number, number]] },
  ] };
  documents.createSketch({ name: 'First', sketch: first });
  documents.createSketch({ name: 'Second', sketch: second });
  documents.selectSketch(first.drawing_id);
  const fixture = TestBed.createComponent(AnnotationWorkspace);
  const http = TestBed.inject(HttpTestingController);
  const editor = fixture.componentInstance;
  return { fixture, editor, documents, storage, http, first, second };
}

describe('Engineering annotation transactions', () => {
  it('authorizes a finished sketch explicitly and publishes one validated patch to the chosen sketch', async () => {
    const { fixture, editor, documents, http, first, second } = setup();
    const before = documents.snapshot();
    const geometry = documents.getSketch(second.drawing_id)!.sketch.entities;
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    editor.chooseSketch(second.drawing_id);
    editor.beginAnnotations();
    editor.entity = 'edge';
    editor.datumLabel = 'B';
    editor.save();
    const request = http.expectOne(endpoint);
    expect(request.request.body.sketch).toMatchObject({ drawing_id: 'second', revision: 3, edit_state: 'finished' });
    request.flush(response(request));
    expect(editor.records()).toMatchObject([{ label: 'B', entity_id: 'edge' }]);
    expect(documents.snapshot()).toBe(before);
    editor.applyAnnotations();
    expect(documents.document()?.active_sketch_id).toBe(first.drawing_id);
    expect(documents.getSketch(second.drawing_id)?.sketch).toMatchObject({
      edit_state: 'finished', revision: 4, entities: geometry, gdt: [{ label: 'B', entity_id: 'edge' }],
    });
    expect(documents.getSketch(first.drawing_id)?.sketch).toMatchObject({ edit_state: 'finished', revision: 7, gdt: [] });
    expect(editor.report()?.revision).toBe(4);
    expect(editor.canEdit()).toBe(false);
    editor.chooseSketch(first.drawing_id);
    expect(editor.records()).toEqual([]);
    expect(editor.report()).toBeNull();
    http.verify();
  });

  it('discards staged records and cancels requests before exposing another sketch', () => {
    const { editor, documents, http, first, second } = setup();
    const before = documents.snapshot();
    editor.beginAnnotations();
    editor.entity = 'edge';
    editor.datumLabel = 'A';
    editor.save();
    const draft = http.expectOne(endpoint);
    draft.flush(response(draft));
    editor.edit(editor.records()[0]);
    editor.datumLabel = 'C';
    editor.save();
    const pending = http.expectOne(endpoint);
    editor.chooseSketch(second.drawing_id);
    expect(editor.sketchId()).toBe(first.drawing_id);
    editor.cancelAnnotations();
    expect(pending.cancelled).toBe(true);
    expect(documents.snapshot()).toBe(before);
    editor.chooseSketch(second.drawing_id);
    editor.beginAnnotations();
    expect(editor.records()).toEqual([]);
    expect(editor.datumLabel).toBe('');
    expect(editor.report()).toBeNull();
    http.verify();
  });

  it('rejects a mismatched response and an exact response after the source revision changes', () => {
    const { editor, documents, http, first } = setup();
    editor.beginAnnotations();
    editor.entity = 'edge';
    editor.datumLabel = 'D';
    editor.save();
    const mismatch = http.expectOne(endpoint);
    mismatch.flush({ ...response(mismatch), drawing_id: 'second' });
    expect(editor.error()).toContain('different annotation data');
    expect(editor.records()).toEqual([]);

    editor.save();
    const stale = http.expectOne(endpoint);
    documents.editSketchById(first.drawing_id, (sketch) => { sketch.entities[0].radius = 6; });
    stale.flush(response(stale));
    expect(editor.canEdit()).toBe(false);
    expect(editor.records()).toEqual([]);
    editor.applyAnnotations();
    expect(documents.getSketch(first.drawing_id)?.sketch.gdt).toEqual([]);
    expect(documents.getSketch(first.drawing_id)?.sketch.entities[0].radius).toBe(6);
    http.verify();
  });

  it('discards validation when the workspace switches to a different account', () => {
    const { editor, documents, storage, http, first } = setup();
    editor.beginAnnotations();
    editor.entity = 'edge';
    editor.datumLabel = 'A';
    editor.save();
    const pending = http.expectOne(endpoint);
    storage.useAccount('second-account');
    documents.createSketch({ name: 'Independent project', sketch: first });
    pending.flush(response(pending));
    expect(editor.canEdit()).toBe(false);
    expect(editor.records()).toEqual([]);
    expect(editor.report()).toBeNull();
    http.verify();
  });
});
