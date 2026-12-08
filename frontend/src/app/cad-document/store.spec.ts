import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ProjectWorkspace, projectsPath, type Project } from '../accounts/projects';
import { StudyDrafts, WorkspaceStorage } from '../core/workspace-storage';
import { makeAnnotation } from '../dxf/annotations';
import { emptySketch, newEntity, normalizeSketch, type Sketch } from '../dxf/model';
import type { SolidFeature } from '../solid/model';
import { normalizeDocumentSketch } from './model';
import { partPayload, readPartFile, type PartProjectData, type ProjectData } from './project-payload';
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

function savedProject(id: string, project_data: ProjectData = legacyProject()): Project {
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
      schema_version: 2,
      document_id: 'plate-sketch',
      active_sketch_id: 'plate-sketch',
      units: 'in',
    });
    expect(store.sketchFinished()).toBe(true);
    expect(store.document()!.sketches[0].sketch.plane).toBe('XY');
    const projected = store.drawing()!.sketch;
    expect(Object.isFrozen(projected.entities[0].points[0])).toBe(true);
    expect(() => {
      projected.entities[0].points[0][0] = 30;
    }).toThrow(TypeError);
    expect(store.features().map((feature) => feature.id)).toEqual(['plate-extrude', 'hole-cut']);
    expect(localStorage.getItem('t360-cad-document')).toBeNull();
  });

  it('defaults old schema-1 document planes to XY and rejects unsupported plane attachments', () => {
    const data = legacyProject();
    const { edit_state, plane, ...geometry } = data.sketch!;
    const old = {
      document: {
        schema_version: 1,
        document_id: 'legacy-part',
        name: data.drawing_name,
        revision: 3,
        units: 'in',
        sketches: [geometry],
        active_sketch_id: geometry.drawing_id,
        features: data.features.map((recipe) => ({ sketch_id: geometry.drawing_id, recipe })),
        parameters: {},
      },
      finishedSketchIds: [geometry.drawing_id],
    };
    storage.write('t360-cad-document', old);
    expect(store.document()).toMatchObject({ schema_version: 2, document_id: 'legacy-part', revision: 3 });
    expect(store.drawing()!.sketch).toMatchObject({ plane, edit_state });
    expect(toLegacyProject(store.snapshot())).toEqual(data);
    expect(storage.read('t360-cad-document')).toEqual(old);

    const before = store.snapshot();
    const wrong = structuredClone(before);
    Reflect.set(wrong.document!.sketches[0].sketch, 'plane', 'ZX');
    expect(() => store.load(wrong)).toThrow('supported sketch plane');
    expect(store.snapshot()).toBe(before);
  });

  it('preserves a plane-aware browser draft when an older client writes to the legacy key', () => {
    const original = fromLegacyProject(legacyProject());
    storage.write('t360-cad-document', original);
    const id = store.createSketch({ plane: 'XZ' })!;
    expect(store.getSketch(id)?.sketch).toMatchObject({ plane: 'XZ', units: 'in' });
    expect(storage.read('t360-cad-document')).toEqual(original);
    expect(storage.read('t360-cad-document-v3')).toEqual({ document: store.document() });
    storage.write('t360-cad-document', { document: null });
    const reopened = TestBed.runInInjectionContext(() => new CadDocumentStore());
    expect(reopened.document()).toEqual(store.document());
    expect(reopened.deleteSketch(id)).toBe(true);
    expect(storage.read('t360-cad-document-v3')).toEqual({ document: reopened.document() });
    storage.useAccount('other-account');
    expect(reopened.document()).toBeNull();
  });

  it('retains planes and sketch-local references through duplicate, selection, visibility and rename', () => {
    const base = normalizeSketch({ ...legacyProject().sketch!, plane: 'YZ' });
    const id = store.createSketch({ sketch: base })!;
    const copy = store.duplicateSketch(id)!;
    const duplicated = store.getSketch(copy)!.sketch;
    const newCircleId = duplicated.entities[1].id;
    expect(newCircleId).not.toBe(base.entities[1].id);
    expect(duplicated).toMatchObject({
      plane: 'YZ', units: 'in', annotations: [{ refs: [newCircleId] }],
      constraints: [{ refs: [{ entity_id: newCircleId }] }],
      gdt: [{ entity_id: newCircleId }, { annotation_id: duplicated.annotations[0].id }],
    });
    expect(store.selectSketch(id)).toBe(true);
    expect(store.renameSketch(id, 'Side profile')).toBe(true);
    expect(store.setSketchVisible(id, false)).toBe(true);
    const before = store.snapshot();
    expect(store.getSketch(id)).toMatchObject({ name: 'Side profile', visible: false, sketch: { plane: 'YZ' } });
    expect(() => store.editSketchById(id, (draft) => { draft.plane = 'XY'; })).toThrow('different work plane');
    expect(() => store.replaceSketch({ name: 'Side profile', sketch: { ...base, plane: 'XZ' } }))
      .toThrow('different work plane');
    expect(store.snapshot()).toBe(before);
    expect(() => toLegacyProject(store.snapshot())).toThrow('visible XY sketch');
  });

  it('ignores legacy solid history for a different drawing', () => {
    const data = legacyProject();
    storage.write('t360-working-drawing', { name: data.drawing_name, sketch: data.sketch });
    storage.write('t360-solid-features', { drawing_id: 'another-sketch', features: data.features });
    expect(store.drawing()?.sketch).toEqual(data.sketch);
    expect(store.features()).toEqual([]);
  });

  it('serializes part metadata, multiple sketches and their native editing states', () => {
    const draft = fromLegacyProject(legacyProject(), 'document-1');
    const document = draft.document!;
    const other = normalizeDocumentSketch({ ...emptySketch(), drawing_id: 'other-sketch', units: 'in' }, 'Other sketch', true);
    document.sketches.push(other);
    document.features.push({
      sketch_id: other.sketch.drawing_id,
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
    expect(saved).not.toHaveProperty('finishedSketchIds');
    expect(saved.document.sketches.map(({ sketch }: { sketch: Sketch }) => sketch.edit_state))
      .toEqual(['finished', 'editing']);
    const reopened = TestBed.runInInjectionContext(() => new CadDocumentStore());
    expect(reopened.document()).toEqual(document);
    expect(reopened.drawing()!.sketch.edit_state).toBe('finished');
    expect(reopened.features().map((feature) => feature.id)).toEqual(['plate-extrude', 'hole-cut']);
    expect(() => toLegacyProject(reopened.snapshot())).toThrow('one visible XY sketch');
  });

  it('creates and selects three independent sketches without rebuilding the part history', () => {
    store.load(fromLegacyProject(legacyProject(), 'part'));
    const original = store.getSketch('plate-sketch')!;
    const history = store.partFeatures();
    const second = store.createSketch()!;
    const third = store.createSketch()!;
    expect(new Set(['plate-sketch', second, third]).size).toBe(3);
    expect(store.sketches().map(({ name }) => name)).toEqual(['Mounting plate', 'Sketch 1', 'Sketch 2']);
    expect(store.sketches().map(({ sketch }) => sketch.units)).toEqual(['in', 'in', 'in']);

    const selection = store.snapshot();
    expect(store.selectSketch(second)).toBe(true);
    expect(store.drawing()?.sketch.drawing_id).toBe(second);
    expect(store.document()?.revision).toBe(selection.document?.revision);
    expect(store.sketches()).toBe(selection.document?.sketches);
    expect(store.partFeatures()).toBe(history);
    expect(store.hasCurrentContent(selection)).toBe(true);
    expect(store.selectSketch('missing')).toBe(false);

    expect(store.editSketchById(second, (sketch) => {
      sketch.entities.push({ ...newEntity('circle', [[20, 10]], 3), id: 'hole' });
    }, selection)).toBe(true);
    expect(store.getSketch('plate-sketch')).toBe(original);
    expect(store.getSketch(second)?.sketch.entities).toMatchObject([{ id: 'hole', radius: 3 }]);
    expect(store.getSketch(third)?.sketch.entities).toEqual([]);
    expect(store.getSketch(second)?.sketch.revision).toBe(2);
    expect(store.partFeatures()).toBe(history);
    expect(store.editSketchById(second, () => { throw Error('stale edit ran'); }, selection)).toBe(false);
  });

  it('changes sketch names and visibility without changing geometry or part units', () => {
    store.load(fromLegacyProject(legacyProject(), 'part'));
    const original = store.getSketch('plate-sketch')!;
    const before = store.document()!;
    expect(store.renameSketch('plate-sketch', 'Base profile')).toBe(true);
    expect(store.setSketchVisible('plate-sketch', false)).toBe(true);
    const renamed = store.getSketch('plate-sketch')!;
    expect(renamed).toMatchObject({ name: 'Base profile', visible: false });
    expect(renamed.sketch).toBe(original.sketch);
    expect(store.document()).toMatchObject({ document_id: 'part', name: before.name, units: 'in', revision: before.revision + 2 });
    expect(store.partFeatures()).toBe(before.features);
    expect(() => toLegacyProject(store.snapshot())).toThrow('visible XY sketch');
  });

  it('duplicates all native references while leaving dependent recipes on the source sketch', () => {
    const data = legacyProject();
    data.sketch!.gdt!.push(
      { id: 'frame', kind: 'datum_frame', name: 'Fixture', datum_ids: ['datum-a'] },
      { id: 'position', kind: 'feature_control', characteristic: 'position', entity_id: 'hole',
        datum_frame_id: 'frame', tolerance: 0.1, zone: 'diametrical' },
    );
    store.load(fromLegacyProject(data));
    const original = store.getSketch('plate-sketch')!;
    const copyId = store.duplicateSketch('plate-sketch', 'Alternate profile')!;
    const copy = store.getSketch(copyId)!;
    expect(copy).toMatchObject({ name: 'Alternate profile', sketch: { drawing_id: copyId, revision: 1, edit_state: 'finished' } });
    const [plate, circle] = copy.sketch.entities;
    expect(plate.id).not.toBe('plate');
    expect(circle.id).not.toBe('hole');
    expect(circle.points).toEqual(original.sketch.entities[1].points);
    const [dimension] = copy.sketch.annotations;
    const [constraint] = copy.sketch.constraints!;
    expect(dimension.id).not.toBe('diameter');
    expect(dimension).toMatchObject({ refs: [circle.id], tolerance: data.sketch!.annotations[0].tolerance });
    expect(constraint.id).not.toBe('drive-radius');
    expect(constraint.refs).toEqual([{ entity_id: circle.id }]);
    const [datum, designation, frame, control] = copy.sketch.gdt!;
    expect(copy.sketch.gdt!.map(({ id }) => id).every((id) => !data.sketch!.gdt!.some((record) => record.id === id))).toBe(true);
    expect(datum).toMatchObject({ entity_id: circle.id });
    expect(designation).toMatchObject({ annotation_id: dimension.id });
    expect(frame).toMatchObject({ datum_ids: [datum.id] });
    expect(control).toMatchObject({ entity_id: circle.id, datum_frame_id: frame.id });
    expect(store.getSketch('plate-sketch')).toBe(original);
    expect(store.featuresForSketch(copyId)).toEqual([]);
    expect(store.partFeatures()).toEqual(data.features.map((recipe) => ({ sketch_id: 'plate-sketch', recipe })));
  });

  it('keeps interleaved features ordered across sketches and protects their source geometry', () => {
    store.load(fromLegacyProject(legacyProject()));
    const [base, cut] = store.partFeatures();
    const second = store.createSketch({ name: 'Hole sketch' })!;
    const spare = store.createSketch({ name: 'Reference sketch' })!;
    const ordered = [base, { ...cut, sketch_id: second }, {
      sketch_id: 'plate-sketch',
      recipe: { id: 'finish-edge', kind: 'fillet' as const, base_id: cut.recipe.id, edge_id: 'edge', size: 0.1 },
    }];
    expect(store.replacePartFeatures(ordered)).toBe(true);
    expect(store.featuresForSketch(second)).toEqual([ordered[1]]);
    expect(store.selectSketch(second)).toBe(true);
    expect(store.editSketchById(second, (sketch) => { sketch.entities.push(newEntity('circle', [[3, 3]], 1)); })).toBe(true);
    const before = store.snapshot();
    expect(() => store.deleteSketch(second)).toThrow('used by features: hole-cut');
    expect(() => store.deleteSketch('plate-sketch')).toThrow('used by features: plate-extrude, finish-edge');
    expect(() => store.replaceFeatures([])).toThrow('ordered part history');
    expect(() => store.replaceSketch({ name: 'Replacement', sketch: emptySketch() })).toThrow('Add a new sketch');
    expect(store.snapshot()).toBe(before);
    expect(store.selectSketch(spare)).toBe(true);
    expect(store.deleteSketch(spare)).toBe(true);
    expect(store.partFeatures()).toEqual(ordered);
    expect(store.document()?.active_sketch_id).toBe('plate-sketch');
    expect(store.getSketch(spare)).toBeUndefined();
  });

  it('rejects duplicate identities, invalid selections and broken ordered dependencies atomically', () => {
    store.load(fromLegacyProject(legacyProject()));
    const before = store.snapshot();
    expect(() => store.createSketch({ name: 'Duplicate ID', sketch: store.drawing()!.sketch })).toThrow('Sketch IDs');
    expect(() => store.editSketchById('plate-sketch', (sketch) => { sketch.entities.push(sketch.entities[0]); }))
      .toThrow('Record IDs');
    const invalid = structuredClone(before);
    invalid.document!.active_sketch_id = 'missing';
    expect(() => store.load(invalid)).toThrow('active sketch');
    const [base, cut] = store.partFeatures();
    expect(() => store.replacePartFeatures([base, base])).toThrow('feature IDs');
    expect(() => store.replacePartFeatures([base, { ...cut, sketch_id: 'missing' }])).toThrow('source sketch');
    expect(() => store.replacePartFeatures([cut, base])).toThrow('earlier feature');
    expect(() => store.replacePartFeatures([base, {
      sketch_id: 'plate-sketch',
      recipe: { id: 'bad-union', kind: 'union', base_id: base.recipe.id, tool_id: base.recipe.id },
    }])).toThrow('distinct earlier features');
    expect(store.snapshot()).toBe(before);
  });

  it('inherits assigned part units and rejects mismatches without interpreting coordinates', () => {
    expect(store.assignPartUnits('cm')).toBe(true);
    const id = store.createSketch()!;
    expect(store.getSketch(id)?.sketch.units).toBe('cm');
    const before = store.snapshot();
    const imported = emptySketch();
    imported.entities = [newEntity('circle', [[10, 20]], 4)];
    expect(() => store.createSketch({ name: 'Millimeter drawing', sketch: imported })).toThrow('Choose geometry in cm');
    expect(() => store.editSketchById(id, (sketch) => { sketch.units = 'in'; })).toThrow('Choose geometry in cm');
    expect(() => store.assignPartUnits('in')).toThrow('Part units');
    expect(store.snapshot()).toBe(before);
    expect(imported.entities[0].points).toEqual([[10, 20]]);
  });

  it('requires explicit unit assignment before adding to an unresolved legacy part', () => {
    const sketch = { ...emptySketch(), units: null, entities: [newEntity('circle', [[3, 4]], 2)] };
    store.load(fromLegacyProject({ drawing_name: 'Unresolved', features: [], sketch }));
    expect(() => store.createSketch()).toThrow('Assign part units');
    expect(store.assignPartUnits('in')).toBe(true);
    const second = store.createSketch()!;
    expect(store.getSketch(sketch.drawing_id)?.sketch.entities).toEqual(sketch.entities);
    expect(store.getSketch(second)?.sketch.units).toBe('in');
  });

  it('parks complete multi-sketch drafts by project and invalidates old scopes', () => {
    storage.useAccount('first');
    storage.useProject('project-a');
    const first = store.createSketch()!;
    const second = store.createSketch()!;
    const before = store.snapshot();

    storage.useProject('project-b');
    const other = store.createSketch()!;
    expect(store.sketches().map(({ sketch }) => sketch.drawing_id)).toEqual([other]);
    expect(store.restore(before)).toBe(false);
    expect(store.editSketchById(first, () => { throw Error('cross-scope edit ran'); }, before)).toBe(false);

    storage.useProject('project-a');
    expect(store.sketches().map(({ sketch }) => sketch.drawing_id)).toEqual([first, second]);
    expect(store.document()?.active_sketch_id).toBe(second);
    expect(store.hasCurrentContent(before)).toBe(false);

    storage.useAccount('second');
    storage.useProject('project-a');
    expect(store.sketches()).toEqual([]);
    expect(store.partFeatures()).toEqual([]);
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
    const edited = normalizeSketch({ ...data.sketch!, warnings: ['New import warning'] });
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
    const project = {
      id: 'project-1',
      name: 'Assembly',
      description: '',
      revision: 4,
      updated_at: '2026-12-04',
      project_data: legacyProject(),
    } satisfies Project;
    const opening = projects.open(project.id);
    http.expectOne({ method: 'GET', url: '/api/v1/projects/project-1?payload_version=3' }).flush(project);
    await opening;
    expect(store.document()?.document_id).toBe(project.id);
    expect(projects.hasUnsavedWork()).toBe(false);
    store.editSketch((sketch) => {
      sketch.warnings.push('Reviewed DXF import');
    });
    expect(projects.hasUnsavedWork()).toBe(true);

    const saving = projects.save();
    const save = http.expectOne({ method: 'PUT', url: '/api/v1/projects/project-1' });
    const data: PartProjectData = save.request.body.project_data;
    expect(save.request.body.revision).toBe(4);
    expect(data.schema_version).toBe(2);
    expect(data.document.sketches[0].sketch).toEqual({
      ...project.project_data.sketch,
      revision: 10,
      warnings: ['Reviewed DXF import'],
    });
    expect(data.document.features).toEqual(project.project_data.features.map((recipe) => ({
      sketch_id: data.document.active_sketch_id, recipe,
    })));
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
    expect(create.request.body).toMatchObject({ name: 'Copied plate', description: 'From scratch' });
    const copy: PartProjectData = create.request.body.project_data;
    expect(copy.document.sketches[0].sketch).toEqual(scratch.sketch);
    expect(copy.document.document_id).not.toBe(store.document()?.document_id);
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
    http.expectOne({ method: 'GET', url: projectsPath + '/copy?payload_version=3' }).flush(saved);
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
    http.expectOne({ method: 'GET', url: path + '?payload_version=3' }).flush(original);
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
    http.expectOne({ method: 'GET', url: path + '?payload_version=3' }).flush(newer);
    await reopening;
    expect(projects.statusLabel()).toBe('Revision conflict');
    expect(projects.details()?.name).toBe('Working assembly');
    expect(store.drawing()?.sketch.warnings).toEqual(['Local change']);

    const reloading = projects.open(original.id, true);
    http.expectOne({ method: 'GET', url: path + '?payload_version=3' }).flush(newer);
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
    http.expectOne({ method: 'GET', url: path + '?payload_version=3' }).flush(original);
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
    http.expectOne({ method: 'GET', url: path + '?payload_version=3' }).flush(saved);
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

  it('saves and reopens the complete part with metadata and ignores active selection for dirty state', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const original = savedProject('project-1');
    const path = projectsPath + '/project-1';
    const opening = projects.open(original.id);
    http.expectOne(path + '?payload_version=3').flush(original);
    await opening;
    const second = store.createSketch({ name: 'Reference holes' })!;
    const third = store.createSketch({ name: 'Construction' })!;
    store.setSketchVisible(second, false);
    const draft = structuredClone(store.snapshot());
    draft.document!.parameters['thickness'] = { name: 'Thickness', value: 0.5, unit: 'in' };
    store.load(draft);
    const saving = projects.save();
    const write = http.expectOne({ method: 'PUT', url: path });
    const data: PartProjectData = write.request.body.project_data;
    expect(data).toEqual(partPayload(draft.document!));
    expect(readPartFile(JSON.parse(JSON.stringify(data)))).toEqual(data);
    expect(() => readPartFile({ ...data, schema_version: 4 })).toThrow('schema version 2 or 3');
    expect(() => readPartFile({ ...data, document: { ...data.document, active_sketch_id: 'missing' } }))
      .toThrow('active sketch');
    const saved = { ...original, project_data: data, revision: 2 };
    write.flush(saved);
    await saving;
    expect(projects.status()).toBe('saved');
    expect(store.selectSketch(second)).toBe(true);
    expect(projects.status()).toBe('saved');
    projects.openScratch();
    const reopening = projects.open(original.id, true);
    http.expectOne(path + '?payload_version=3').flush(saved);
    await reopening;
    expect(store.document()).toEqual(draft.document);
    expect(store.document()?.active_sketch_id).toBe(third);
    expect(store.getSketch(second)?.visible).toBe(false);
    expect(projects.studySource(store.sketches()[0].sketch)).toEqual({
      document_id: original.id, sketch_id: store.sketches()[0].sketch.drawing_id,
      sketch_revision: store.sketches()[0].sketch.revision,
    });
    expect(() => projects.studySource({ ...store.sketches()[0].sketch, revision: 73 })).toThrow('source sketch');
  });

  it('saves, reopens, copies and exports a project with independent principal planes', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const original = savedProject('principal-planes');
    const path = projectsPath + '/' + original.id;
    const opening = projects.open(original.id);
    http.expectOne(path + '?payload_version=3').flush(original);
    await opening;

    const xz = store.createSketch({ plane: 'XZ' })!;
    const yz = store.createSketch({ plane: 'YZ' })!;
    const saving = projects.save();
    const write = http.expectOne({ method: 'PUT', url: path });
    const envelope: PartProjectData = write.request.body.project_data;
    expect(envelope.schema_version).toBe(3);
    expect(envelope.document.features.map(({ recipe }) => recipe)).toEqual(legacyProject().features);
    expect(() => readPartFile({ ...envelope, schema_version: 2 })).toThrow('require part JSON schema version 3');
    expect(readPartFile(JSON.parse(JSON.stringify(envelope)))).toEqual(envelope);
    const saved = { ...original, revision: 2, project_data: envelope };
    write.flush(saved);
    await saving;

    projects.openScratch();
    const reopening = projects.open(original.id, true);
    http.expectOne(path + '?payload_version=3').flush(saved);
    await reopening;
    expect(store.document()).toEqual(envelope.document);
    expect(store.sketches().map(({ sketch }) => sketch.plane)).toEqual(['XY', 'XZ', 'YZ']);
    const copying = projects.create('Principal copy', '', 'draft');
    const create = http.expectOne({ method: 'POST', url: projectsPath });
    const copied: PartProjectData = create.request.body.project_data;
    expect(copied.schema_version).toBe(3);
    expect(copied.document.document_id).not.toBe(envelope.document.document_id);
    expect(copied.document.sketches).toEqual(envelope.document.sketches);
    create.flush(savedProject('copied-principal-planes', copied));
    await copying;

    expect(store.deleteSketch(xz)).toBe(true);
    expect(store.deleteSketch(yz)).toBe(true);
    const savingCopy = projects.save();
    const updateCopy = http.expectOne({ method: 'PUT', url: projectsPath + '/copied-principal-planes' });
    const trimmed: PartProjectData = updateCopy.request.body.project_data;
    expect(trimmed.schema_version).toBe(3);
    expect(readPartFile(JSON.parse(JSON.stringify(trimmed)))).toEqual(trimmed);
    updateCopy.flush({ ...savedProject('copied-principal-planes', trimmed), revision: 2 });
    await savingCopy;
  });

  it('negotiates an XY project with a version-2 server that rejects the version-3 query', async () => {
    storage.useAccount('engineer');
    const projects = TestBed.inject(ProjectWorkspace);
    const http = TestBed.inject(HttpTestingController);
    const original = savedProject('legacy-server');
    const path = projectsPath + '/' + original.id;
    const opening = projects.open(original.id);
    http.expectOne(path + '?payload_version=3').flush({
      detail: { code: 'invalid_input', fields: [{ field: ['payload_version'], code: 'literal_error' }] },
    }, { status: 422, statusText: 'Unprocessable Content' });
    await vi.waitFor(() => http.expectOne(path + '?payload_version=2').flush(original));
    await expect(opening).resolves.toBe(true);
    expect(store.drawing()!.sketch.plane).toBe('XY');
    expect(projects.partEnvelopeVersion()).toBe(2);
  });
});
