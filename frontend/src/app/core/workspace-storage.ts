import { Injectable, linkedSignal, signal } from '@angular/core';

export interface WorkspaceScope {
  readonly accountId: string | null;
  readonly projectId: string | null;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceStorage {
  private readonly context = signal<WorkspaceScope>({
    accountId: null,
    projectId: null,
  });
  readonly scope = this.context.asReadonly();
  private readonly privateDrafts = new Map<string | null, Map<string, unknown>>();

  useAccount(accountId: string | null) {
    if (this.context().accountId === accountId) return;
    this.privateDrafts.clear();
    this.context.set({ accountId, projectId: null });
  }

  useProject(projectId: string | null) {
    this.context.set({ accountId: this.context().accountId, projectId });
  }

  discardProject(projectId: string) {
    this.privateDrafts.delete(projectId);
    if (this.context().projectId === projectId) this.useProject(null);
  }

  read<T>(key: string): T | null {
    const { accountId, projectId } = this.scope();
    if (accountId) return (this.privateDrafts.get(projectId)?.get(key) as T | undefined) ?? null;
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  }

  write(key: string, value: unknown) {
    const { accountId, projectId } = this.scope();
    if (!accountId) {
      localStorage.setItem(key, JSON.stringify(value));
      return;
    }
    let draft = this.privateDrafts.get(projectId);
    if (!draft) {
      draft = new Map();
      this.privateDrafts.set(projectId, draft);
    }
    draft.set(key, structuredClone(value));
  }
}

export interface StudyDraft {
  kind: 'geometry' | 'cad_stack' | 'stack';
  name: string;
  input: unknown;
}

@Injectable({ providedIn: 'root' })
export class StudyDrafts {
  private readonly key = 't360-study-drafts';
  constructor(private storage: WorkspaceStorage) {}
  private readonly drafts = linkedSignal((): readonly StudyDraft[] =>
    this.storage.scope().accountId ? this.storage.read<StudyDraft[]>(this.key) ?? [] : [],
  );
  readonly items = this.drafts.asReadonly();

  replace(items: readonly StudyDraft[]) {
    this.drafts.set(items);
    if (this.storage.scope().accountId) this.storage.write(this.key, items);
  }

  record(draft: StudyDraft) {
    this.replace([...this.items().filter((other) => other.kind !== draft.kind), draft]);
  }
}
