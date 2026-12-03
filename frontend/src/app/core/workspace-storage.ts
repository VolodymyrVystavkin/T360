import { Injectable, linkedSignal, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class WorkspaceStorage {
  private readonly context = signal<{ accountId: string | null; projectId: string | null }>({
    accountId: null,
    projectId: null,
  });
  readonly scope = this.context.asReadonly();
  private readonly privateDraft = new Map<string, unknown>();

  useAccount(accountId: string | null) {
    if (this.context().accountId !== accountId) this.reset(accountId, null);
  }

  useProject(projectId: string | null) {
    this.reset(this.context().accountId, projectId);
  }

  read<T>(key: string): T | null {
    if (this.scope().accountId) return (this.privateDraft.get(key) as T | undefined) ?? null;
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  }

  write(key: string, value: unknown) {
    if (this.scope().accountId) this.privateDraft.set(key, structuredClone(value));
    else localStorage.setItem(key, JSON.stringify(value));
  }

  private reset(accountId: string | null, projectId: string | null) {
    this.privateDraft.clear();
    this.context.set({ accountId, projectId });
  }
}

export interface StudyDraft {
  kind: 'geometry' | 'cad_stack' | 'stack';
  name: string;
  input: unknown;
}

@Injectable({ providedIn: 'root' })
export class StudyDrafts {
  constructor(private storage: WorkspaceStorage) {}
  readonly items = linkedSignal((): StudyDraft[] => {
    this.storage.scope();
    return [];
  });

  record(draft: StudyDraft) {
    this.items.update((items) => [...items.filter((other) => other.kind !== draft.kind), draft]);
  }
}
