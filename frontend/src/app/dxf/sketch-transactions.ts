import { Injectable, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { SingleSketchDrawing } from '../cad-document/release-one';
import { CadDocumentStore, type CadDocumentVersion } from '../cad-document/store';
import { pruneEngineeringAnnotations } from '../gdt/model';
import type { SolidFeature } from '../solid/model';
import { checkAnnotationCollisions, removeOrphanAnnotations, syncAnnotations } from './annotations';
import type { ConstraintResult } from './constraint-types';
import { type Annotation, type Entity, type Sketch, normalizeSketch } from './model';
import { SketchEditSession } from './sketch-edit-session';

interface GeometryEdit {
  add?: readonly Entity[];
  replace?: readonly Entity[];
  remove?: ReadonlySet<string>;
  layer?: string;
}

function synchronizeAnnotations(sketch: Sketch) {
  removeOrphanAnnotations(sketch);
  pruneEngineeringAnnotations(sketch);
  syncAnnotations(sketch);
  checkAnnotationCollisions(sketch);
}

/** One editor's undo history over the shared CAD document. */
@Injectable()
export class SketchTransactions {
  private readonly documents = inject(CadDocumentStore);
  readonly session = inject(SketchEditSession, { optional: true });
  private readonly target = computed(() =>
    this.session ? this.session.current()?.working : this.documents,
  );
  private readonly source = computed(() => this.target() ?? this.documents);
  private readonly sketchId = computed(() => this.session?.current()?.sketchId);
  readonly version = computed(() => this.source().snapshot());
  readonly scope = this.version().scope;
  readonly drawing = computed(() => {
    const id = this.sketchId();
    if (!id) return this.source().drawing();
    const entry = this.source().getSketch(id);
    return entry ? { name: entry.name, sketch: entry.sketch } : null;
  });
  readonly working = computed(() => this.drawing() ?? this.source().drawingOrBlank());
  readonly finished = computed(() => this.drawing()?.sketch.edit_state === 'finished');
  private readonly past: CadDocumentVersion[] = [];
  private readonly future: CadDocumentVersion[] = [];
  private lastEdit?: CadDocumentVersion;

  constructor() {
    this.session?.ended.pipe(takeUntilDestroyed()).subscribe(() => this.resetHistory());
  }

  get canUndo() {
    return this.lastEdit === this.version() && this.past.length > 0;
  }
  get canRedo() {
    return this.lastEdit === this.version() && this.future.length > 0;
  }

  isCurrent(version: CadDocumentVersion) {
    return !!this.target() && version.scope === this.scope && this.version() === version;
  }

  private resetHistory() {
    this.past.length = 0;
    this.future.length = 0;
    this.lastEdit = undefined;
  }

  rename(name: string) {
    const version = this.version();
    if (!this.isCurrent(version) || !name.trim()) return;
    const working = this.working();
    if (name === working.name) return;
    const target = this.target()!;
    const changed = this.drawing()
      ? target.renameSketch(working.sketch.drawing_id, name, version)
      : !this.sketchId() && target.createSketch({ name, sketch: working.sketch }, version);
    if (changed) this.record(version, false);
  }

  createSketch(name: string, expected = this.version()): boolean {
    if (!this.isCurrent(expected) || this.sketchId()) return false;
    if (!this.target()!.createSketch({ name }, expected)) return false;
    this.record(expected, true);
    return true;
  }

  edit(edit: (draft: Sketch) => void, expected = this.version(), checkpoint = true): boolean {
    if (!this.isCurrent(expected)) return false;
    const target = this.target()!;
    const id = this.sketchId();
    const apply = (draft: Sketch) => {
      edit(draft);
      synchronizeAnnotations(draft);
    };
    const changed = id ? target.editSketchById(id, apply, expected)
      : target.editSketch(apply, expected, this.working());
    if (changed) this.record(expected, checkpoint);
    return changed;
  }

  replace(
    drawing: SingleSketchDrawing,
    expected = this.version(),
    features?: readonly SolidFeature[],
  ): boolean {
    if (!this.isCurrent(expected)) return false;
    const id = this.sketchId();
    if (id && (drawing.sketch.drawing_id !== id || expected.document?.active_sketch_id !== id || features)) {
      return false;
    }
    const sketch = normalizeSketch(structuredClone(drawing.sketch));
    synchronizeAnnotations(sketch);
    const changed = this.target()!.replaceSketch(
      { name: drawing.name, sketch },
      expected,
      features,
    );
    if (changed) this.record(expected, true);
    return changed;
  }

  geometry({ add = [], replace = [], remove, layer }: GeometryEdit): boolean {
    const replacements = new Map(replace.map((item) => [item.id, item]));
    return this.edit((draft) => {
      draft.entities = draft.entities
        .filter((item) => !remove?.has(item.id))
        .map((item) => {
          const replacement = replacements.get(item.id);
          return replacement ? { ...replacement, revision: (item.revision || 1) + 1 } : item;
        });
      draft.entities.push(...add);
      if (layer && !draft.layers.includes(layer)) draft.layers.push(layer);
      if (remove && draft.constraints)
        draft.constraints = draft.constraints.filter((constraint) =>
          constraint.refs.every((ref) => !remove.has(ref.entity_id)),
        );
    });
  }

  applySolve(result: ConstraintResult, expected: CadDocumentVersion): boolean {
    const changed = new Map(result.changed_entities.map((item) => [item.id, item]));
    return this.edit((draft) => {
      draft.entities = draft.entities.map((item) => changed.get(item.id) ?? item);
      draft.constraints = result.constraints;
    }, expected);
  }

  annotation(
    id: string,
    edit: (annotation: Annotation, draft: Sketch) => void,
    expected = this.version(),
  ): boolean {
    if (!this.isCurrent(expected) || !this.working().sketch.annotations.some((a) => a.id === id))
      return false;
    return this.edit((draft) => {
      const annotation = draft.annotations.find((item) => item.id === id)!;
      edit(annotation, draft);
      annotation.revision++;
      annotation.updated_at = new Date().toISOString();
    }, expected);
  }

  undo() {
    return this.restore(this.past, this.future);
  }
  redo() {
    return this.restore(this.future, this.past);
  }

  private record(previous: CadDocumentVersion, checkpoint: boolean) {
    const current = this.version();
    if (current === previous) return;
    if (this.lastEdit && this.lastEdit !== previous) {
      this.past.length = 0;
      this.future.length = 0;
    }
    if (checkpoint) {
      this.past.push(previous);
      if (this.past.length > 100) this.past.shift();
      this.future.length = 0;
    }
    this.lastEdit = current;
  }

  private restore(from: CadDocumentVersion[], to: CadDocumentVersion[]): boolean {
    const current = this.version();
    const previous = from.at(-1);
    if (!previous || current !== this.lastEdit || !this.isCurrent(current)) return false;
    // Keep a renamed sketch's name when undoing or redoing geometry on that sketch.
    const id = this.sketchId() ?? previous.document?.active_sketch_id;
    const drawing = this.drawing();
    const target = previous.document && drawing && drawing.sketch.drawing_id === id
      ? { ...previous, document: {
          ...previous.document,
          sketches: previous.document.sketches.map((entry) =>
            entry.sketch.drawing_id === id ? { ...entry, name: drawing.name } : entry),
        } }
      : previous;
    if (!this.target()?.restore(target, current)) return false;
    from.pop();
    to.push(current);
    this.lastEdit = this.version();
    return true;
  }
}
