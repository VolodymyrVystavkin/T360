import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ProjectWorkspace, projectsPath, type Project } from '../accounts/projects';
import { StudyDrafts, WorkspaceStorage } from '../core/workspace-storage';
import { makeAnnotation } from '../dxf/annotations';
import { emptySketch, newEntity, normalizeSketch, type Sketch } from '../dxf/model';
import type { SolidFeature } from '../solid/model';
import { normalizeDocumentSketch } from './model';
import { fromLegacyProject, toLegacyProject, type LegacyProjectData } from './release-one';
import { CadDocumentStore } from './store';

function legacyProject(): LegacyProjectData {
  const sketch = normalizeSketch({
    drawing_id: 'plate-sketch',
    revision: 9,
    units: 'in',
    edit_state: 'finished',
    entities: [
      {
        ...newEntity('polyline', [
          [0, 0],
          [8, 0],
          [8, 6],
          [0, 6],
        ]),
        id: 'plate',
        closed: true,
        revision: 3,
      },
      {
        ...newEntity('circle', [[4, 3]], 1),
        id: 'hole',
        feature_role: 'hole',
        source_handle: 'A7',
        revision: 4,
      },
    ],
    hidden_layers: ['ASME Y14.5'],
    constraints: [{ id: 'drive-radius', kind: 'radius', refs: [{ entity_id: 'hole' }], value: 1 }],
    import_report: {
      version: 'AC1024',
      original_insunits: 1,
      editable_entity_count: 2,
      flattened_insert_count: 0,
      unsupported: [{ entity_or_reason: 'TEXT', count: 1 }],
    },
  });
  const dimension = makeAnnotation('diameter', ['hole'], sketch, 'manual')!;
  sketch.annotations = [
    {
      ...dimension,
      id: 'diameter',
      revision: 5,
      tolerance: { plus: 0.1, minus: 0.05 },
      placement: { position: [7, 5], manual: true, collision: false },
    },
  ];
  sketch.gdt = [
    { id: 'datum-a', kind: 'datum', label: 'A', entity_id: 'hole' },
    {
      id: 'reference',
      kind: 'dimension_designation',
      designation: 'reference',
      annotation_id: 'diameter',
    },
  ];
  return {
    drawing_name: 'Mounting plate',
    sketch,
    features: [
      { id: 'plate-extrude', kind: 'extrude', boundary_id: 'plate', depth: 0.5, hole_ids: [] },
      { id: 'hole-cut', kind: 'hole', base_id: 'plate-extrude', circle_id: 'hole' },
    ],
  };
}

function savedProject(id: string, project_data = legacyProject()): Project {
  return { id, name: 'Assembly', description: '', revision: 1, updated_at: '2026-12-04', project_data };
}

describe('shared CAD document', () => {
  let storage: WorkspaceStorage;
  let store: CadDocumentStore;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    storage = TestBed.inject(WorkspaceStorage);
    store = TestBed.inject(CadDocumentStore);
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.clear();
  });

  it('loads legacy browser drafts and matching solid recipes with their original metadata', () => {
    const data = legacyProject();
    storage.write('t360-working-drawing', { name: data.drawing_name, sketch: data.sketch });
    storage.write('t360-solid-features', { drawing_id: 'plate-sketch', features: data.features });

    expect(toLegacyProject(store.snapshot())).toEqual(data);
    expect(store.document()).toMatchObject({
      schema_version: 1,
      document_id: 'plate-sketch',
      active_sketch_id: 'plate-sketch',
      units: 'in',
    });
    expect(store.sketchFinished()).toBe(true);
    expect(store.document()!.sketches[0].plane).toBe('XY');
    const projected = store.drawing()!.sketch;
    expect(Object.isFrozen(projected.entities[0].points[0])).toBe(true);
    expect(() => {
      projected.entities[0].points[0][0] = 30;
    }).toThrow(TypeError);
    expect(store.features().map((feature) => feature.id)).toEqual(['plate-extrude', 'hole-cut']);
    expect(localStorage.getItem('t360-cad-document')).toBeNull();
  });

  it('defaults old schema-1 document planes to XY and rejects unsupported plane attachments', () => {
    const draft = fromLegacyProject(legacyProject());
    const old = structuredClone(draft);
    Reflect.deleteProperty(old.document!.sketches[0], 'plane');
    store.load(old);
    expect(store.document()!.sketches[0].plane).toBe('XY');
    expect(toLegacyProject(store.snapshot()).sketch?.plane).toBe('XY');

    const wrong = structuredClone(draft);
    Reflect.set(wrong.document!.sketches[0], 'plane', 'XZ');
    const before = store.snapshot();
    expect(() => store.load(wrong)).toThrow('XY sketch plane');
    expect(store.snapshot()).toBe(before);
  });

  it('ignores legacy solid history for a different drawing', () => {
    const data = legacyProject();
    storage.write('t360-working-drawing', { name: data.drawing_name, sketch: data.sketch });
    storage.write('t360-solid-features', { drawing_id: 'another-sketch', features: data.features });
    expect(store.drawing()?.sketch).toEqual(data.sketch);
    expect(store.features()).toEqual([]);
  });

  it('serializes multiple sketches, feature ownership and parameters separately from the editing state', () => {
    const draft = fromLegacyProject(legacyProject(), 'document-1');
    const document = draft.document!;
    const other = normalizeDocumentSketch({
      ...emptySketch(),
      drawing_id: 'other-sketch',
      units: 'mm',
    });
    document.sketches.push(other);
    document.features.push({
      sketch_id: other.drawing_id,
      recipe: {
        id: 'other-extrusion',
        kind: 'extrude',
        boundary_id: 'other-profile',
        depth: 10,
        hole_ids: [],
      },
    });
    document.parameters['thickness'] = { name: 'Plate thickness', value: 0.5, unit: 'in' };
    store.load(draft);

    const saved = JSON.parse(localStorage.getItem('t360-cad-document')!);
    expect(saved.document).toEqual(document);
    expect(saved.document.sketches[0]).not.toHaveProperty('edit_state');
    expect(saved.finishedSketchIds).toEqual(['plate-sketch']);
    const reopened = TestBed.runInInjectionContext(() => new CadDocumentStore());
    expect(reopened.document()).toEqual(document);
    expect(reopened.drawing()!.sketch.edit_state).toBe('finished');
    expect(reopened.features().map((feature) => feature.id)).toEqual(['plate-extrude', 'hole-cut']);
    expect(() => toLegacyProject(reopened.snapshot())).toThrow('one sketch');
  });

  it('commits edits together and retains the old snapshot and storage on a rejected transaction', () => {
    store.load(fromLegacyProject(legacyProject()));
    const before = store.snapshot();
    const stored = localStorage.getItem('t360-cad-document');
    const changeRadius = (sketch: Sketch) => {
      sketch.entities[1].radius = 2;
      sketch.constraints![0].value = 2;
      sketch.annotations[0].measured_value = 4;
    };
    expect(() =>
      store.editSketch((draft) => {
        changeRadius(draft);
        expect(store.snapshot()).toBe(before);
        throw new Error('Rejected edit');
      }),
    ).toThrow('Rejected edit');
    expect(store.snapshot()).toBe(before);
    expect(localStorage.getItem('t360-cad-document')).toBe(stored);

    expect(store.editSketch(changeRadius)).toBe(true);
    expect(store.document()?.revision).toBe(before.document!.revision + 1);
    expect(store.drawing()!.sketch).toMatchObject({
      revision: 10,
      constraints: [{ id: 'drive-radius', value: 2 }],
      annotations: [{ id: 'diameter', measured_value: 4 }],
    });
    expect(store.drawing()!.sketch.entities[1].radius).toBe(2);
    const committed = store.snapshot();
    expect(store.editSketch(changeRadius)).toBe(true);
    expect(store.snapshot()).toBe(committed);
    expect(
      store.editSketch(() => {
        throw new Error('stale editor ran');
      }, before),
    ).toBe(false);

    const feature = {
      id: 'next-cut',
      kind: 'hole',
      base_id: 'hole-cut',
      circle_id: 'hole',
    } as const;
    expect(() => store.replaceFeatures([feature])).toThrow('earlier feature');
    expect(store.snapshot()).toBe(committed);
    expect(store.replaceFeatures([...store.features(), feature])).toBe(true);
    expect(store.features().map(({ id }) => id)).toEqual(['plate-extrude', 'hole-cut', 'next-cut']);
    expect(store.drawing()!.sketch.revision).toBe(10);
  });

  it('keeps the revision of an identical restored drawing and advances it for changed content', () => {
    const data = legacyProject();
    store.load(fromLegacyProject(data));
    const before = store.snapshot();
    store.replaceSketch({ name: 'New sketch', sketch: emptySketch() });
    expect(store.features()).toEqual([]);
    expect(store.restore(before)).toBe(true);
    expect(store.drawing()?.sketch.drawing_id).toBe('plate-sketch');
    expect(store.drawing()?.sketch.revision).toBe(9);
    expect(store.features()).toEqual(data.features);
    expect(store.document()?.document_id).toBe(before.document!.document_id);
    store.replaceSketch({ name: 'Other sketch', sketch: emptySketch() });
    const edited = { ...data.sketch!, warnings: ['New import warning'] };
    store.replaceSketch({ name: data.drawing_name, sketch: edited });
    expect(store.drawing()?.sketch.revision).toBe(10);
  });

  it('keeps the drawing revision when native validation adds defaults and reorders keys', () => {
    const sketch = normalizeSketch({
      drawing_id: 'native-round-trip',
      revision: 7,
      units: 'mm',
      entities: [newEntity('circle', [[15, 20]], 3)],
    });
    store.replaceSketch({ name: 'Circle', sketch });
    const entity = sketch.entities[0];
    const validated = {
      import_report: null,
      ...sketch,
      constraints: [],
      gdt: [],
      entities: [{ feature_role: null, source_type: null, segments: null, ...entity }],
    };
    const before = store.snapshot();
    expect(store.replaceSketch({ name: 'Circle', sketch: validated })).toBe(true);
    expect(store.snapshot()).toBe(before);

    store.replaceSketch({ name: 'Another drawing', sketch: emptySketch() });
    expect(store.replaceSketch({ name: 'Circle', sketch: validated })).toBe(true);
    expect(store.drawing()?.sketch.revision).toBe(7);
    expect(store.drawing()?.sketch.entities[0].id).toBe(entity.id);
  });

  it('keeps signed-in drafts in the account and project scope and rejects updates across scopes', () => {
    const anonymous = legacyProject();
    store.load(fromLegacyProject(anonymous));
    const browserDraft = localStorage.getItem('t360-cad-document');
    storage.useAccount('engineer-a');
    expect(store.drawing()).toBeNull();
    storage.useProject('project-a');
    store.load(fromLegacyProject(legacyProject(), 'project-a'));
    const privateVersion = store.snapshot();

    expect(store.editSketch(() => storage.useAccount('engineer-b'), privateVersion)).toBe(false);
    expect(store.document()).toBeNull();
    expect(store.restore(privateVersion)).toBe(false);
    expect(store.replaceFeatures([], privateVersion)).toBe(false);
    expect(localStorage.getItem('t360-cad-document')).toBe(browserDraft);

    storage.useAccount('engineer-a');
    expect(store.document()).toBeNull();
    storage.useProject('project-a');
    store.load(fromLegacyProject(legacyProject(), 'project-a'));
    storage.useProject('project-b');
    expect(store.document()).toBeNull();
    storage.useAccount(null);
    expect(toLegacyProject(store.snapshot())).toEqual(anonymous);
  });

  it('opens and saves a legacy project through the existing project endpoints', async () => {
    storage.useAccount('engineer');
    const http = TestBed.inject(HttpTestingController);
    const projects = TestBed.inject(ProjectWorkspace);
    const project: Project = {
      id: 'project-1',
      name: 'Assembly',
      description: '',
      revision: 4,
      updated_at: '2026-12-04',
      project_data: legacyProject(),
    };
    const opening = projects.open(project.id);
    http.expectOne({ method: 'GET', url: '/api/v1/projects/project-1' }).flush(project);
    await opening;
    expect(store.document()?.document_id).toBe(project.id);
    expect(projects.hasUnsavedWork()).toBe(false);
    store.editSketch((sketch) => {
      sketch.warnings.push('Reviewed DXF import');
    });
    expect(projects.hasUnsavedWork()).toBe(true);

    const saving = projects.save();
    const save = http.expectOne({ method: 'PUT', url: '/api/v1/projects/project-1' });
    const data: LegacyProjectData = save.request.body.project_data;
    expect(save.request.body.revision).toBe(4);
    expect(Object.keys(data).sort()).toEqual(['drawing_name', 'features', 'sketch']);
    expect(data.sketch).toEqual({
      ...project.project_data.sketch,
      revision: 10,
      warnings: ['Reviewed DXF import'],
    });
    expect(data.features).toEqual(project.project_data.features);
    save.flush({ ...project, revision: 5, project_data: data });
    await saving;
    expect(projects.hasUnsavedWork()).toBe(false);
  });

  it('opens a new empty project without moving the scratch drawing, features or studies', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const studies = TestBed.inject(StudyDrafts);
    const scratch = legacyProject();
    const study = { kind: 'stack' as const, name: 'Scratch stack', input: { samples: 100 } };
    store.load(fromLegacyProject(scratch));
    studies.record(study);
    expect(projects.statusLabel()).toBe('No project open');
    expect(projects.canCreateFromDraft()).toBe(true);

    const creating = projects.create('Blank plate', '', 'empty');
    const create = http.expectOne({ method: 'POST', url: projectsPath });
    expect(create.request.body).toEqual({ name: 'Blank plate', description: '' });
    create.flush(savedProject('empty', { sketch: null, drawing_name: 'Untitled drawing', features: [] }));
    await expect(creating).resolves.toBe(true);
    expect(store.document()?.document_id).toBe('empty');
    expect(store.drawing()).toBeNull();
    expect(store.features()).toEqual([]);
    expect(studies.items()).toEqual([]);
    expect(projects.statusLabel()).toBe('Saved');

    projects.openScratch();
    expect(projects.active()).toBeNull();
    expect(toLegacyProject(store.snapshot())).toEqual(scratch);
    expect(studies.items()).toEqual([study]);
  });

  it('copies the selected draft into the first saved revision and preserves independent working edits', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const studies = TestBed.inject(StudyDrafts);
    const scratch = legacyProject();
    const study = { kind: 'stack' as const, name: 'Scratch stack', input: { samples: 100 } };
    store.load(fromLegacyProject(scratch));
    studies.record(study);

    const creating = projects.create('Copied plate', 'From scratch', 'draft');
    const create = http.expectOne({ method: 'POST', url: projectsPath });
    expect(create.request.body).toEqual({ name: 'Copied plate', description: 'From scratch', project_data: scratch });
    store.editSketch((sketch) => { sketch.warnings.push('Scratch edit during creation'); });
    const saved = savedProject('copy', create.request.body.project_data);
    create.flush(saved);
    await creating;
    expect(projects.active()?.revision).toBe(1);
    expect(projects.statusLabel()).toBe('Saved');
    expect(toLegacyProject(store.snapshot())).toEqual(scratch);
    expect(studies.items()).toEqual([study]);
    store.editSketch((sketch) => { sketch.warnings.push('Edited in project'); });
    studies.record({ ...study, name: 'Project stack' });

    projects.openScratch();
    expect(store.drawing()?.sketch.warnings).toEqual(['Scratch edit during creation']);
    expect(studies.items()).toEqual([study]);
    const opening = projects.open(saved.id);
    http.expectOne({ method: 'GET', url: projectsPath + '/copy' }).flush(saved);
    await opening;
    expect(projects.statusLabel()).toBe('Unsaved changes');
    expect(store.drawing()?.sketch.warnings).toEqual(['Edited in project']);
    expect(studies.items()[0].name).toBe('Project stack');
  });

  it('reports save failures and revision conflicts while retaining the draft until explicit reload', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const original = savedProject('assembly');
    const path = projectsPath + '/assembly';
    const opening = projects.open(original.id);
    http.expectOne(path).flush(original);
    await opening;
    projects.editDetails({ name: 'Working assembly' });
    expect(projects.statusLabel()).toBe('Unsaved changes');
    store.editSketch((sketch) => { sketch.warnings.push('Local change'); });
    const working = store.snapshot();

    const failed = projects.save();
    expect(projects.statusLabel()).toBe('Saving');
    http.expectOne({ method: 'PUT', url: path }).flush(null, { status: 503, statusText: 'Unavailable' });
    await expect(failed).rejects.toMatchObject({ status: 503 });
    expect(projects.statusLabel()).toBe('Save failed');
    expect(projects.saveIssue()?.message).toContain('Try Save Project again');

    const conflicting = projects.save();
    const save = http.expectOne({ method: 'PUT', url: path });
    expect(save.request.body).toMatchObject({ revision: 1, name: 'Working assembly' });
    save.flush(null, { status: 409, statusText: 'Conflict' });
    await expect(conflicting).rejects.toMatchObject({ status: 409 });
    expect(projects.statusLabel()).toBe('Revision conflict');
    expect(projects.saveIssue()?.message).toContain('newer saved revision');
    expect(projects.active()?.revision).toBe(1);
    expect(store.snapshot()).toBe(working);

    projects.openScratch();
    const newer = { ...original, revision: 2, name: 'New server name' };
    const reopening = projects.open(original.id);
    http.expectOne({ method: 'GET', url: path }).flush(newer);
    await reopening;
    expect(projects.statusLabel()).toBe('Revision conflict');
    expect(projects.details()?.name).toBe('Working assembly');
    expect(store.drawing()?.sketch.warnings).toEqual(['Local change']);

    const reloading = projects.open(original.id, true);
    http.expectOne({ method: 'GET', url: path }).flush(newer);
    await reloading;
    expect(projects.details()?.name).toBe('New server name');
    expect(projects.active()?.revision).toBe(2);
    expect(projects.statusLabel()).toBe('Saved');
    expect(toLegacyProject(store.snapshot())).toEqual(newer.project_data);
  });

  it('keeps edits made during a save and compares them with the returned saved revision', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const original = savedProject('assembly');
    const path = projectsPath + '/assembly';
    const opening = projects.open(original.id);
    http.expectOne(path).flush(original);
    await opening;

    projects.editDetails({ name: 'First edit' });
    const saving = projects.save();
    const sent = http.expectOne({ method: 'PUT', url: path });
    projects.editDetails({ name: original.name });
    store.editSketch((sketch) => { sketch.warnings.push('Added while saving'); });
    sent.flush({ ...original, revision: 2, name: sent.request.body.name });
    await saving;
    expect(projects.statusLabel()).toBe('Unsaved changes');
    expect(projects.details()?.name).toBe(original.name);
    expect(store.drawing()?.sketch.warnings).toEqual(['Added while saving']);

    const savingAgain = projects.save();
    const latest = http.expectOne({ method: 'PUT', url: path });
    expect(latest.request.body).toMatchObject({ revision: 2, name: original.name });
    latest.flush({ ...original, revision: 3, project_data: latest.request.body.project_data });
    await savingAgain;
    expect(projects.statusLabel()).toBe('Saved');
  });

  it('keeps scratch and parked project data private when a previous account request finishes late', async () => {
    storage.useAccount('first-account');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const studies = TestBed.inject(StudyDrafts);
    const saved = savedProject('private');
    const path = projectsPath + '/private';
    store.load(fromLegacyProject(legacyProject()));
    studies.record({ kind: 'stack', name: 'Private study', input: {} });
    const opening = projects.open(saved.id);
    http.expectOne(path).flush(saved);
    await opening;
    projects.editDetails({ name: 'Private title' });
    const saving = projects.save();
    const sent = http.expectOne({ method: 'PUT', url: path });

    storage.useAccount('second-account');
    sent.flush({ ...saved, revision: 2, name: sent.request.body.name });
    await expect(saving).resolves.toBe(false);
    expect(projects.statusLabel()).toBe('No project open');
    expect(projects.details()).toBeNull();
    expect(store.drawing()).toBeNull();
    expect(studies.items()).toEqual([]);
    storage.useAccount('first-account');
    expect(store.drawing()).toBeNull();
    expect(studies.items()).toEqual([]);
    storage.useProject(saved.id);
    expect(projects.active()).toBeNull();
    expect(store.drawing()).toBeNull();
  });

  it('prevents sending document-only data to the single-sketch project API', async () => {
    storage.useAccount('engineer');
    const http = TestBed.inject(HttpTestingController);
    const projects = TestBed.inject(ProjectWorkspace);
    const opening = projects.open('project-1');
    http.expectOne('/api/v1/projects/project-1').flush({
      id: 'project-1',
      name: 'Assembly',
      description: '',
      revision: 1,
      updated_at: '2026-12-04',
      project_data: legacyProject(),
    });
    await opening;
    const draft = structuredClone(store.snapshot());
    draft.document!.parameters['thickness'] = { name: 'Thickness', value: 0.5, unit: 'in' };
    store.load(draft);
    await expect(projects.save()).rejects.toThrow('one sketch');
    http.expectNone({ method: 'PUT', url: '/api/v1/projects/project-1' });
    expect(store.document()!.parameters['thickness'].value).toBe(0.5);
  });
});
