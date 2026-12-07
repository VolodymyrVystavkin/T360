import { Injectable, inject, linkedSignal } from '@angular/core';
import { WorkspaceStorage } from '../core/workspace-storage';
import type { ModelResult } from './model';

interface PartPreview {
  signature: string;
  result: ModelResult;
}

/** Retains one validated kernel preview across routes within the same workspace scope. */
@Injectable({ providedIn: 'root' })
export class PartPreviewCache {
  private readonly scope = inject(WorkspaceStorage).scope;
  private readonly preview = linkedSignal((): PartPreview | null => {
    this.scope();
    return null;
  });
  readonly current = this.preview.asReadonly();

  remember(signature: string, result: ModelResult) {
    this.preview.set({ signature, result });
  }

  clear() {
    this.preview.set(null);
  }
}
