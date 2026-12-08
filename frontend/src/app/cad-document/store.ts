import { computed, inject, Injectable, linkedSignal } from '@angular/core';
import { WorkspaceStorage, type WorkspaceScope } from '../core/workspace-storage';
import { syncAnnotations } from '../dxf/annotations';
import { emptySketch, type Sketch } from '../dxf/model';
import { finishIssues } from '../dxf/sketch-workspace';
import type { SolidFeature } from '../solid/model';
import { duplicateSketchGeometry } from './duplicate-sketch';
import {
  activeSketch,
  checkCadDocument,
  checkDocumentUnits,
  emptyPart,
  hasNonXYSketches,
  loadCadDocument,
  normalizeDocumentSketch,
  type CadDocument,
  type CadDocumentDraft,
  type DocumentFeature,
  type DocumentSketch,
} from './model';
import {
  activeFeatures,
  fromLegacyProject,
  readBrowserDraft,
  singleSketchDrawing,
  untitledDrawing,
  type CadAnalysisDrawingSource,
  type LegacyBrowserDraft,
  type SingleSketchDrawing,
} from './release-one';
import type { WorkPlane } from './work-plane';

const documentKey = 't360-cad-document';
const planeDocumentKey = 't360-cad-document-v3';
const emptyRecords = Object.freeze([]);

export interface NewSketchOptions {
  name?: string;
  sketch?: Sketch;
  plane?: WorkPlane;
}

export interface CadDocumentVersion extends CadDocumentDraft {
  readonly scope: WorkspaceScope;
  readonly content: object;
}

interface StoreState {
  version: CadDocumentVersion;
  error: string;
}

interface DocumentBacking {
  scope(): WorkspaceScope;
  read(scope: WorkspaceScope): StoreState;
  write?(draft: CadDocumentDraft): void;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

/** The native API may reorder object properties and fill optional fields with null. */
export function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right || (left == null && right == null)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameJsonValue(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const before = Object.hasOwn(a, key) ? a[key] : undefined;
    const after = Object.hasOwn(b, key) ? b[key] : undefined;
    if (!sameJsonValue(before, after)) return false;
  }
  return true;
}

function scopedVersion(
  document: CadDocument | null,
  scope: WorkspaceScope,
  error = '',
  content: object = Object.freeze({}),
): StoreState {
  return { version: Object.freeze({ document: freeze(document), scope, content }), error };
}

export class CadDocumentState implements CadAnalysisDrawingSource {
  constructor(private readonly backing: DocumentBacking) {}

  private readonly state = linkedSignal(() => this.backing.read(this.backing.scope()));
  private readonly revisions = linkedSignal(() => {
    this.backing.scope();
    return { document: 0, drawings: new Map<string, Sketch>() };
  });
  private readonly blankSketch = linkedSignal(() => {
    this.backing.scope();
    return freeze(emptySketch());
  });

  readonly snapshot = computed(() => this.state().version);
  readonly document = computed(() => this.snapshot().document);
  readonly sketches = computed<readonly DocumentSketch[]>(() => this.document()?.sketches ?? emptyRecords);
  readonly partFeatures = computed<readonly DocumentFeature[]>(() => this.document()?.features ?? emptyRecords);
  readonly drawing = computed(() => freeze(singleSketchDrawing(this.snapshot())));
  readonly drawingOrBlank = computed(() => {
    const drawing = this.drawing();
    if (drawing) return drawing;
    const part = this.document();
    const blank = this.blankSketch();
    return freeze({
      name: part?.name ?? untitledDrawing,
      sketch: part ? { ...blank, units: part.units } : blank,
    });
  });
  // Single-sketch readers use this projection. Modeling consumes partFeatures in global order.
  readonly features = computed(() => freeze(activeFeatures(this.document())));
  readonly sketchFinished = computed(() => this.drawing()?.sketch.edit_state === 'finished');
  readonly storageError = computed(() => this.state().error);

  private publish(document: CadDocument | null, scope: WorkspaceScope, content?: object) {
    let error = '';
    try {
      this.backing.write?.({ document });
    } catch {
      error = 'Browser storage unavailable or full. Keep this tab open to retain CAD work.';
    }
    this.state.set(scopedVersion(document, scope, error, content));
  }

  /** Load a project or a migrated draft with its saved IDs and revisions intact. */
  load(draft: CadDocumentDraft) {
    const document = draft.document ? loadCadDocument(draft.document) : null;
    this.revisions.set({
      document: document?.revision ?? 0,
      drawings: new Map(),
    });
    this.publish(document, this.backing.scope());
  }

  getSketch(id: string): DocumentSketch | undefined {
    return this.sketches().find(({ sketch }) => sketch.drawing_id === id);
  }

  featuresForSketch(id: string): readonly DocumentFeature[] {
    return this.partFeatures().filter((feature) => feature.sketch_id === id);
  }

  /** Selection is saved in the draft without creating a new content version. */
  selectSketch(id: string, expected = this.snapshot()): boolean {
    if (this.snapshot() !== expected || !this.getSketch(id)) return false;
    const document = expected.document!;
    if (document.active_sketch_id !== id) {
      this.publish({ ...document, active_sketch_id: id }, expected.scope, expected.content);
    }
    return true;
  }

  hasCurrentContent(expected: CadDocumentVersion): boolean {
    const current = this.snapshot();
    return current.scope === expected.scope && current.content === expected.content;
  }

  createSketch(drawing: NewSketchOptions = {}, expected = this.snapshot()): string | null {
    if (!this.hasCurrentContent(expected)) return null;
    const current = this.snapshot();
    const part = current.document ?? emptyPart(drawing.sketch ? drawing.sketch.units : 'mm');
    if (part.units === null && part.sketches.length) {
      throw new Error('Assign part units before adding another sketch.');
    }
    const sketch = drawing.sketch ?? emptySketch(drawing.plane, part.units);
    const entry = normalizeDocumentSketch(sketch, drawing.name ?? this.nextSketchName(), true);
    if (drawing.plane !== undefined && entry.sketch.plane !== drawing.plane) {
      throw new Error('The imported sketch must use its saved work plane.');
    }
    const next = { ...part, sketches: [...part.sketches, entry], active_sketch_id: sketch.drawing_id };
    return this.commit(next, current) ? sketch.drawing_id : null;
  }

  private nextSketchName(): string {
    const names = new Set(this.sketches().map(({ name }) => name));
    let index = 1;
    while (names.has(`Sketch ${index}`)) index++;
    return `Sketch ${index}`;
  }

  assignPartUnits(units: string, expected = this.snapshot()): boolean {
    if (!this.hasCurrentContent(expected)) return false;
    if (typeof units !== 'string' || !units) throw new Error('Choose a unit for the part.');
    checkDocumentUnits(units);
    const current = this.snapshot();
    const part = current.document ?? emptyPart(units);
    if (part.units !== null && part.units !== units && part.sketches.length) {
      throw new Error('Part units can be changed before adding sketches. Use matching units for new geometry.');
    }
    const sketches = part.units === units ? part.sketches : part.sketches.map((entry) => {
      const sketch = structuredClone(entry.sketch);
      sketch.units = units;
      syncAnnotations(sketch);
      return { ...entry, sketch };
    });
    return this.commit({ ...part, units, sketches }, current);
  }

  renameSketch(id: string, name: string, expected = this.snapshot()): boolean {
    if (!this.hasCurrentContent(expected)) return false;
    const current = this.snapshot();
    const entry = this.getSketch(id);
    if (!entry) return false;
    return this.updateSketch(current.document!, { ...entry, name }, current);
  }

  setSketchVisible(id: string, visible: boolean, expected = this.snapshot()): boolean {
    if (!this.hasCurrentContent(expected)) return false;
    const current = this.snapshot();
    const entry = this.getSketch(id);
    return !!entry && this.updateSketch(current.document!, { ...entry, visible }, current);
  }

  duplicateSketch(id: string, name?: string, expected = this.snapshot()): string | null {
    if (!this.hasCurrentContent(expected)) return null;
    const entry = this.getSketch(id);
    if (!entry) return null;
    return this.createSketch({ name, sketch: duplicateSketchGeometry(entry.sketch) }, expected);
  }

  deleteSketch(id: string, expected = this.snapshot()): boolean {
    if (!this.hasCurrentContent(expected)) return false;
    const current = this.snapshot();
    const part = current.document;
    const entry = this.getSketch(id);
    if (!part || !entry) return false;
    const dependents = this.featuresForSketch(id);
    if (dependents.length) {
      throw new Error(`Sketch "${entry.name}" is used by features: ${dependents.map(({ recipe }) => recipe.id).join(', ')}.`);
    }
    const sketches = part.sketches.filter(({ sketch }) => sketch.drawing_id !== id);
    return this.commit({
      ...part,
      sketches,
      active_sketch_id: part.active_sketch_id === id ? sketches[0]?.sketch.drawing_id ?? null : part.active_sketch_id,
    }, current);
  }

  editSketch(
    edit: (draft: Sketch) => void,
    expected = this.snapshot(),
    initial?: SingleSketchDrawing,
  ): boolean {
    if (this.snapshot() !== expected) return false;
    const id = expected.document?.active_sketch_id;
    if (id) return this.editStoredSketch(id, edit, expected, true);
    if (!initial) return false;
    const sketch = structuredClone(initial.sketch);
    edit(sketch);
    if (sketch.drawing_id !== initial.sketch.drawing_id) {
      throw new Error('Use a sketch replacement to change the drawing ID.');
    }
    return this.replaceSketch({ name: initial.name, sketch }, expected);
  }

  editSketchById(id: string, edit: (draft: Sketch) => void, expected = this.snapshot()): boolean {
    return this.editStoredSketch(id, edit, expected);
  }

  finishSketch(id: string, expected = this.snapshot()): boolean {
    return this.editSketchById(id, (sketch) => {
      const issues = finishIssues(sketch);
      if (issues.length) throw new Error(issues.join(' '));
      sketch.edit_state = 'finished';
    }, expected);
  }

  private editStoredSketch(
    id: string,
    edit: (draft: Sketch) => void,
    expected: CadDocumentVersion,
    allowLegacyUnitAssignment = false,
  ): boolean {
    if (!this.hasCurrentContent(expected)) return false;
    const current = this.snapshot();
    const part = current.document;
    const entry = this.getSketch(id);
    if (!part || !entry) return false;
    const draft = structuredClone(entry.sketch);
    edit(draft);
    if (draft.drawing_id !== id) throw new Error('Editing a sketch must keep its drawing ID.');
    const updated = normalizeDocumentSketch(draft, entry.name, entry.visible);
    const units = (allowLegacyUnitAssignment || part.units === null) && part.sketches.length === 1
      ? updated.sketch.units : part.units;
    return this.updateSketch({ ...part, units }, updated, current);
  }

  private updateSketch(part: CadDocument, entry: DocumentSketch, expected: CadDocumentVersion): boolean {
    const sketches = part.sketches.map((record) =>
      record.sketch.drawing_id === entry.sketch.drawing_id ? entry : record,
    );
    return this.commit({ ...part, sketches }, expected);
  }

  /** Explicit replacement for the Release 1 import and restore workflow. */
  replaceSketch(
    drawing: SingleSketchDrawing,
    expected = this.snapshot(),
    savedFeatures?: readonly SolidFeature[],
  ): boolean {
    if (this.snapshot() !== expected) return false;
    const source = expected.document;
    const previous = activeSketch(source);
    const id = drawing.sketch.drawing_id;
    const sameSketch = previous?.sketch.drawing_id === id;
    const entry = normalizeDocumentSketch(drawing.sketch, drawing.name, sameSketch ? previous.visible : true);
    if (source && source.sketches.length > 1) {
      if (!sameSketch || savedFeatures !== undefined) {
        throw new Error('Add a new sketch explicitly to keep the existing sketches and part history.');
      }
      return this.updateSketch(source, entry, expected);
    }
    const part = source ?? emptyPart(entry.sketch.units, id, drawing.name);
    const features = savedFeatures
      ? savedFeatures.map((recipe) => ({ sketch_id: id, recipe: structuredClone(recipe) }))
      : sameSketch ? part.features : [];
    return this.commit({ ...part, units: entry.sketch.units, sketches: [entry], active_sketch_id: id, features }, expected);
  }

  /** The old feature form can still supply one complete single-sketch recipe list. */
  replaceFeatures(features: readonly SolidFeature[], expected = this.snapshot()): boolean {
    if (this.snapshot() !== expected) return false;
    const source = expected.document;
    const id = source?.active_sketch_id;
    if (!source || !id) return false;
    if (source.sketches.length > 1) throw new Error('Update the complete ordered part history.');
    return this.replacePartFeatures(features.map((recipe) => ({ sketch_id: id, recipe })), expected);
  }

  replacePartFeatures(features: readonly DocumentFeature[], expected = this.snapshot()): boolean {
    if (!this.hasCurrentContent(expected)) return false;
    const current = this.snapshot();
    return !!current.document && this.commit({ ...current.document, features: structuredClone([...features]) }, current);
  }

  /** Publish only the target sketch from an isolated edit. */
  commitSketchEdit(id: string, staged: CadDocumentVersion, base: CadDocumentVersion): boolean {
    const edit = this.sketchEdit(id, staged, base);
    return !!edit && this.commit(edit.document, edit.current);
  }

  projectSketchEdit(id: string, staged: CadDocumentVersion, base: CadDocumentVersion): CadDocument | null {
    const edit = this.sketchEdit(id, staged, base);
    return edit ? this.prepareCommit(edit.document, edit.current) : null;
  }

  private sketchEdit(id: string, staged: CadDocumentVersion, base: CadDocumentVersion) {
    if (staged.scope !== base.scope || !this.hasCurrentContent(base) || !staged.document) return null;
    const current = this.snapshot();
    const entry = staged.document.sketches.find(({ sketch }) => sketch.drawing_id === id);
    if (!entry || (current.document && current.document.document_id !== staged.document.document_id)) return null;
    const part = current.document ?? emptyPart(staged.document.units, staged.document.document_id, staged.document.name);
    const prior = this.getSketch(id);
    const unchanged = prior && sameJsonValue({ ...entry.sketch, revision: prior.sketch.revision }, prior.sketch);
    const updated = unchanged ? { ...entry, sketch: prior.sketch } : entry;
    const sketches = prior
      ? part.sketches.map((record) => record === prior ? updated : record)
      : [...part.sketches, updated];
    const selection = prior ? part.active_sketch_id : id;
    return { current, document: { ...part, units: part.units ?? staged.document.units, sketches, active_sketch_id: selection } };
  }

  restore(snapshot: CadDocumentVersion, expected = this.snapshot()): boolean {
    if (snapshot.scope !== expected.scope) return false;
    return this.commit(snapshot.document, expected);
  }

  private prepareCommit(next: CadDocument | null, expected: CadDocumentVersion): CadDocument | null {
    const previous = expected.document;
    const revisions = this.revisions();
    const oldSketches = new Map(previous?.sketches.map(({ sketch }) => [sketch.drawing_id, sketch]));
    let document: CadDocument | null = null;
    if (next) {
      const sketches = next.sketches.map((entry) => {
        const { sketch } = entry;
        const old = oldSketches.get(sketch.drawing_id) ?? revisions.drawings.get(sketch.drawing_id);
        if (!old || old === sketch) return entry;
        if (old.plane !== sketch.plane) throw new Error('Create a new sketch to use a different work plane.');
        const changed = !sameJsonValue({ ...sketch, revision: old.revision }, old);
        const revision = Math.max(sketch.revision, old.revision + Number(changed));
        if (!changed && revision === old.revision) return { ...entry, sketch: old };
        return revision === sketch.revision ? entry : { ...entry, sketch: { ...sketch, revision } };
      });
      document = {
        ...next,
        revision: previous?.revision ?? next.revision,
        sketches: sketches.every((entry, index) => entry === next.sketches[index]) ? next.sketches : sketches,
      };
      checkCadDocument(document);
    }
    if (sameJsonValue(document, previous)) return previous;
    const revision = Math.max(next?.revision ?? 0, Math.max(previous?.revision ?? 0, revisions.document) + 1);
    return document && { ...document, revision };
  }

  private commit(next: CadDocument | null, expected: CadDocumentVersion): boolean {
    if (this.snapshot() !== expected) return false;
    const previous = expected.document;
    const document = this.prepareCommit(next, expected);
    if (document === previous) return true;

    // Track replaced sketches so undo and import only reuse a source revision for identical content.
    const revisions = this.revisions();
    const nextIds = new Set(document?.sketches.map(({ sketch }) => sketch.drawing_id));
    for (const { sketch } of previous?.sketches ?? []) {
      if (!nextIds.has(sketch.drawing_id)) revisions.drawings.set(sketch.drawing_id, sketch);
    }
    for (const id of nextIds) revisions.drawings.delete(id);
    revisions.document = document?.revision ?? Math.max(previous?.revision ?? 0, revisions.document) + 1;
    this.publish(document, expected.scope);
    return true;
  }
}

@Injectable({ providedIn: 'root' })
export class CadDocumentStore extends CadDocumentState {
  constructor() {
    const storage = inject(WorkspaceStorage);
    super({
      scope: storage.scope,
      read: (scope) => readDraft(storage, scope),
      write: (draft) => {
        // Write plane-capable drafts where a cached XY-only client cannot replace them.
        const key = hasNonXYSketches(draft.document) || storage.read<CadDocumentDraft>(planeDocumentKey)
          ? planeDocumentKey : documentKey;
        storage.write(key, draft);
      },
    });
  }

  /** A sketch command session uses the same document operations with no storage backing. */
  stage(base = this.snapshot()): CadDocumentState {
    return new CadDocumentState({
      scope: () => base.scope,
      read: (scope) => scopedVersion(base.document, scope),
    });
  }
}

function readDraft(storage: WorkspaceStorage, scope: WorkspaceScope): StoreState {
  try {
    const saved = storage.read<CadDocumentDraft>(planeDocumentKey) ??
      storage.read<CadDocumentDraft | LegacyBrowserDraft>(documentKey);
    if (saved) return scopedVersion(readBrowserDraft(saved), scope);
    const drawing = storage.read<SingleSketchDrawing>('t360-working-drawing');
    const history = storage.read<{ drawing_id: string; features: SolidFeature[] }>(
      't360-solid-features',
    );
    const draft = drawing
      ? fromLegacyProject({
          drawing_name: drawing.name,
          sketch: drawing.sketch,
          features:
            history?.drawing_id === drawing.sketch.drawing_id && Array.isArray(history.features)
              ? history.features
              : [],
        })
      : { document: null };
    return scopedVersion(draft.document, scope);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid CAD draft.';
    return scopedVersion(null, scope, `Could not read the saved CAD document in this tab. ${message}`);
  }
}
