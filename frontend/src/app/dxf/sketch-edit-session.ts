import { computed, inject, Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { CadDocumentStore, type CadDocumentState, type CadDocumentVersion } from '../cad-document/store';

interface SketchDraft {
  base: CadDocumentVersion;
  working: CadDocumentState;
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
    return !!draft && draft.working.snapshot().document !== draft.base.document;
  }

  matchesCommitted() {
    return this.current()?.base === this.documents.snapshot() && !this.hasChanges;
  }

  begin() {
    if (this.current()) return;
    this.cancel();
    const base = this.documents.snapshot();
    this.draft.set({ base, working: this.documents.stage(base) });
  }

  commit(): boolean {
    const draft = this.current();
    if (!draft || !this.documents.restore(draft.working.snapshot(), draft.base)) return false;
    this.cancel();
    return true;
  }

  cancel() {
    if (!this.draft()) return;
    this.draft.set(null);
    this.stopped.next();
  }
}
