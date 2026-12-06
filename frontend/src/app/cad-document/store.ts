import { computed, inject, Injectable, linkedSignal } from '@angular/core';
import { WorkspaceStorage, type WorkspaceScope } from '../core/workspace-storage';
import { emptySketch, normalizeSketch, type Sketch } from '../dxf/model';
import type { SolidFeature } from '../solid/model';
import {
  checkFeatureOrder,
  loadCadDocument,
  normalizeDocumentSketch,
  type DocumentFeature,
  type DocumentSketch,
} from './model';
import {
  activeFeatures,
  fromLegacyProject,
  singleSketchDrawing,
  untitledDrawing,
  type CadAnalysisDrawingSource,
  type CadDocumentDraft,
  type SingleSketchDrawing,
} from './release-one';

const documentKey = 't360-cad-document';

export interface CadDocumentVersion extends CadDocumentDraft {
  readonly scope: WorkspaceScope;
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

interface PriorSketch {
  sketch: DocumentSketch;
  finished: boolean;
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

const emptyDraft = (): CadDocumentDraft => ({ document: null, finishedSketchIds: [] });

function replaceRecipes(current: DocumentFeature[], id: string, features: readonly SolidFeature[]) {
  const index = current.findIndex((feature) => feature.sketch_id === id);
  const ordered = current.filter((feature) => feature.sketch_id !== id);
  const replacements = features.map((recipe) => ({
    sketch_id: id,
    recipe: structuredClone(recipe),
  }));
  ordered.splice(index < 0 ? ordered.length : index, 0, ...replacements);
  return ordered;
}

function scopedVersion(draft: CadDocumentDraft, scope: WorkspaceScope, error = ''): StoreState {
  return { version: Object.freeze({ ...freeze(draft), scope }), error };
}

export class CadDocumentState implements CadAnalysisDrawingSource {
  constructor(private readonly backing: DocumentBacking) {}

  private readonly state = linkedSignal(() => this.backing.read(this.backing.scope()));
  private readonly revisions = linkedSignal(() => {
    this.backing.scope();
    return { document: 0, drawings: new Map<string, PriorSketch>() };
  });
  private readonly blankSketch = linkedSignal(() => {
    this.backing.scope();
    return freeze(emptySketch());
  });

  readonly snapshot = computed(() => this.state().version);
  readonly document = computed(() => this.snapshot().document);
  readonly drawing = computed(() => freeze(singleSketchDrawing(this.snapshot())));
  readonly drawingOrBlank = computed(
    () =>
      this.drawing() ??
      freeze({
        name: this.document()?.name ?? untitledDrawing,
        sketch: this.blankSketch(),
      }),
  );
  readonly features = computed(() => freeze(activeFeatures(this.document())));
  readonly sketchFinished = computed(() =>
    this.snapshot().finishedSketchIds.includes(this.document()?.active_sketch_id ?? ''),
  );
  readonly storageError = computed(() => this.state().error);

  private publish(draft: CadDocumentDraft, scope: WorkspaceScope) {
    let error = '';
    try {
      this.backing.write?.(draft);
    } catch {
      error = 'Browser storage unavailable or full. Keep this tab open to retain CAD work.';
    }
    this.state.set(scopedVersion(draft, scope, error));
  }

  /** Load a project or a migrated draft with its saved IDs and revisions intact. */
  load(draft: CadDocumentDraft) {
    const document = draft.document ? loadCadDocument(draft.document) : null;
    const finishedSketchIds =
      document?.sketches
        .map((sketch) => sketch.drawing_id)
        .filter((id) => draft.finishedSketchIds.includes(id)) ?? [];
    this.revisions.set({
      document: document?.revision ?? 0,
      drawings: new Map(),
    });
    this.publish({ document, finishedSketchIds }, this.backing.scope());
  }

  editSketch(
    edit: (draft: Sketch) => void,
    expected = this.snapshot(),
    initial?: SingleSketchDrawing,
  ): boolean {
    if (this.snapshot() !== expected) return false;
    const drawing = singleSketchDrawing(expected) ?? initial;
    if (!drawing) return false;
    const sketch = structuredClone(drawing.sketch);
    edit(sketch);
    if (sketch.drawing_id !== drawing.sketch.drawing_id) {
      throw new Error('Use a sketch replacement to change the drawing ID.');
    }
    return this.replaceSketch({ name: drawing.name, sketch }, expected);
  }

  replaceSketch(
    drawing: SingleSketchDrawing,
    expected = this.snapshot(),
    savedFeatures?: readonly SolidFeature[],
  ): boolean {
    if (this.snapshot() !== expected) return false;
    const sketch = normalizeSketch(structuredClone(drawing.sketch));
    const source = expected.document;
    const oldId = source?.active_sketch_id;
    const id = sketch.drawing_id;
    const model = normalizeDocumentSketch(sketch);
    const sketches = [...(source?.sketches ?? [])];
    const index = sketches.findIndex((item) => item.drawing_id === oldId);
    if (id !== oldId && sketches.some((item) => item.drawing_id === id)) {
      throw new Error('This drawing ID is already used by another sketch in the document.');
    }
    if (index < 0) sketches.push(model);
    else sketches[index] = model;
    const finished = sketches
      .map((item) => item.drawing_id)
      .filter((sketchId) =>
        sketchId === id
          ? sketch.edit_state === 'finished'
          : expected.finishedSketchIds.includes(sketchId),
      );
    const retained =
      source?.features.filter((feature) => feature.sketch_id !== oldId || oldId === id) ?? [];
    const features = savedFeatures ? replaceRecipes(retained, id, savedFeatures) : retained;
    if (savedFeatures)
      checkFeatureOrder(features, new Set(sketches.map((item) => item.drawing_id)));
    return this.commit(
      {
        finishedSketchIds: finished,
        document: {
          schema_version: 1,
          document_id: source?.document_id ?? id,
          name: drawing.name,
          revision: source?.revision ?? 1,
          units: model.units,
          sketches,
          active_sketch_id: id,
          features,
          parameters: source?.parameters ?? {},
        },
      },
      expected,
    );
  }

  replaceFeatures(features: readonly SolidFeature[], expected = this.snapshot()): boolean {
    if (this.snapshot() !== expected) return false;
    const source = expected.document;
    const id = source?.active_sketch_id;
    if (!source || !id) return false;
    const ordered = replaceRecipes(source.features, id, features);
    checkFeatureOrder(ordered, new Set(source.sketches.map((sketch) => sketch.drawing_id)));
    return this.commit(
      {
        document: { ...source, features: ordered },
        finishedSketchIds: expected.finishedSketchIds,
      },
      expected,
    );
  }

  restore(snapshot: CadDocumentVersion, expected = this.snapshot()): boolean {
    if (snapshot.scope !== expected.scope) return false;
    return this.commit(
      { document: snapshot.document, finishedSketchIds: snapshot.finishedSketchIds },
      expected,
    );
  }

  private commit(draft: CadDocumentDraft, expected: CadDocumentVersion): boolean {
    if (this.snapshot() !== expected) return false;
    const previous = expected.document;
    const next = draft.document;
    const revisions = this.revisions();
    const oldSketches = new Map(previous?.sketches.map((sketch) => [sketch.drawing_id, sketch]));
    const document = next && {
      ...next,
      revision: previous?.revision ?? next.revision,
      sketches: next.sketches.map((sketch) => {
        const id = sketch.drawing_id;
        const activeOld = oldSketches.get(id);
        const prior = revisions.drawings.get(id);
        const old = activeOld ?? prior?.sketch;
        if (!old) return sketch;
        const finished = activeOld ? expected.finishedSketchIds.includes(id) : prior!.finished;
        const changed =
          finished !== draft.finishedSketchIds.includes(id) ||
          (old !== sketch && !sameJsonValue({ ...sketch, revision: old.revision }, old));
        const revision = Math.max(sketch.revision, old.revision + Number(changed));
        return revision === sketch.revision ? sketch : { ...sketch, revision };
      }),
    };
    if (
      sameJsonValue(document, previous) &&
      sameJsonValue(draft.finishedSketchIds, expected.finishedSketchIds)
    )
      return true;

    // Track replaced sketches so undo and import only reuse a source revision for identical content.
    const nextIds = new Set(document?.sketches.map((sketch) => sketch.drawing_id));
    for (const [id, sketch] of oldSketches) {
      if (!nextIds.has(id))
        revisions.drawings.set(id, { sketch, finished: expected.finishedSketchIds.includes(id) });
    }
    for (const id of nextIds) revisions.drawings.delete(id);
    const priorRevision = Math.max(previous?.revision ?? 0, revisions.document);
    revisions.document = Math.max(next?.revision ?? 0, priorRevision + 1);
    this.publish(
      {
        document: document && { ...document, revision: revisions.document },
        finishedSketchIds: draft.finishedSketchIds,
      },
      expected.scope,
    );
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
      write: (draft) => storage.write(documentKey, draft),
    });
  }

  /** A sketch command session uses the same document operations with no storage backing. */
  stage(base = this.snapshot()): CadDocumentState {
    return new CadDocumentState({
      scope: () => base.scope,
      read: (scope) => scopedVersion(base, scope),
    });
  }
}

function readDraft(storage: WorkspaceStorage, scope: WorkspaceScope): StoreState {
  try {
    const saved = storage.read<CadDocumentDraft>(documentKey);
    if (saved) {
      if (!Object.hasOwn(saved, 'document') || !Array.isArray(saved.finishedSketchIds)) {
        throw new Error('Invalid CAD draft.');
      }
      const document = saved.document ? loadCadDocument(saved.document) : null;
      const finishedSketchIds = document
        ? document.sketches
            .map((sketch) => sketch.drawing_id)
            .filter((id) => saved.finishedSketchIds.includes(id))
        : [];
      return scopedVersion({ document, finishedSketchIds }, scope);
    }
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
      : emptyDraft();
    return scopedVersion(draft, scope);
  } catch {
    return scopedVersion(emptyDraft(), scope, 'Could not read the saved CAD document in this tab.');
  }
}
