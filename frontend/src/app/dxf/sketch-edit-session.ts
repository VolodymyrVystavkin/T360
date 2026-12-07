import { computed, inject, Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { CadDocument } from '../cad-document/model';
import { CadDocumentStore, sameJsonValue, type CadDocumentState, type CadDocumentVersion } from '../cad-document/store';
import type { Sketch } from './model';

interface SketchDraft {
  base: CadDocumentVersion;
  working: CadDocumentState;
  sketchId?: string;
}

export interface SketchEditCandidate {
  readonly document: CadDocument;
  readonly sketchId: string;
  readonly commit: () => boolean;
}

/** The unified workspace owns one staged edit of the active sketch. */
@Injectable()
export class SketchEditSession {
  private readonly documents = inject(CadDocumentStore);
  private readonly draft = signal<SketchDraft | null>(null);
  private readonly stopped = new Subject<void>();
  readonly ended = this.stopped.asObservable();
  readonly current = computed(() => {
    const draft = this.draft();
    return draft?.base.scope === this.documents.snapshot().scope ? draft : null;
  });

  get hasChanges() {
    const draft = this.current();
    return !!draft && draft.working.document()?.revision !== draft.base.document?.revision;
  }

  matchesCommitted() {
    return !!this.committedSketch();
  }

  committedSketch(): Sketch | undefined {
    const draft = this.current();
    if (!draft || !this.documents.hasCurrentContent(draft.base)) return undefined;
    const id = draft.sketchId ?? draft.base.document?.active_sketch_id;
    if (!id) return undefined;
    const saved = this.documents.getSketch(id)?.sketch;
    const working = draft.working.getSketch(id)?.sketch;
    if (saved && working && sameJsonValue({ ...working, revision: saved.revision, edit_state: saved.edit_state }, saved)) {
      return saved;
    }
    return undefined;
  }

  /** Keep the current editor's one-sketch and legacy route entry behavior. */
  begin() {
    if (this.current()) return;
    this.cancel();
    const base = this.documents.snapshot();
    const part = base.document;
    const sketchId = part && part.sketches.length > 1 ? part.active_sketch_id ?? undefined : undefined;
    this.draft.set({ base, working: this.documents.stage(base), sketchId });
  }

  beginNewSketch(name?: string, sketch?: Sketch): string | null {
    if (this.current()) return null;
    const base = this.documents.snapshot();
    const working = this.documents.stage(base);
    const sketchId = working.createSketch({ name, sketch });
    if (sketchId) {
      this.cancel();
      this.draft.set({ base, working, sketchId });
    }
    return sketchId;
  }

  beginEditSketch(sketchId: string): boolean {
    if (this.current()) return false;
    const base = this.documents.snapshot();
    const working = this.documents.stage(base);
    if (!working.selectSketch(sketchId) ||
        !working.editSketchById(sketchId, (sketch) => { sketch.edit_state = 'editing'; })) return false;
    this.cancel();
    this.draft.set({ base, working, sketchId });
    return true;
  }

  finish(): boolean {
    const draft = this.current();
    if (!draft || !this.documents.hasCurrentContent(draft.base)) return false;
    if (draft.sketchId) return this.prepare(true)?.commit() ?? false;
    const id = draft.sketchId ?? draft.working.document()?.active_sketch_id;
    return !!id && draft.working.finishSketch(id) && this.commit();
  }

  /** Validate this exact candidate before publishing. Cancel and stale edits invalidate the commit. */
  prepare(finish: boolean): SketchEditCandidate | null {
    const draft = this.current();
    if (!draft?.sketchId) return null;
    const { sketchId, base, working } = draft;
    const version = working.snapshot();
    const candidate = this.documents.stage(version);
    if (finish && !candidate.finishSketch(sketchId)) return null;
    const staged = candidate.snapshot();
    const document = this.documents.projectSketchEdit(sketchId, staged, base);
    if (!document) return null;
    return {
      document, sketchId,
      commit: () => {
        if (draft !== this.current() || working.snapshot() !== version ||
            !this.documents.commitSketchEdit(sketchId, staged, base)) return false;
        this.cancel();
        return true;
      },
    };
  }

  commit(): boolean {
    const draft = this.current();
    if (!draft) return false;
    const staged = draft.working.snapshot();
    const published = draft.sketchId
      ? this.documents.commitSketchEdit(draft.sketchId, staged, draft.base)
      : this.documents.restore(staged, draft.base);
    if (!published) return false;
    this.cancel();
    return true;
  }

  cancel() {
    if (!this.draft()) return;
    this.draft.set(null);
    this.stopped.next();
  }
}
