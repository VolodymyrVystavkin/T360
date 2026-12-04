import { DestroyRef, Injectable, Signal, computed, inject, signal } from '@angular/core';
import type { LoadingPresentation, LoadingVariant } from './loading-presentation';

export const GLOBAL_LOADING_SCOPE = 'global';
export const LOADING_REVEAL_DELAY = 180;

export interface LoadingOptions {
  scope: string;
  type: string;
  message: string;
  variant: LoadingVariant;
  progress?: number | null;
  blocking?: boolean;
  visibleAfter?: number;
  cancel?: () => void;
  cancelLabel?: string;
}

type LoadingStatus = 'loading' | 'completed' | 'failed' | 'cancelled';

export interface LoadingOperation extends LoadingPresentation {
  id: number;
  scope: string;
  type: string;
  startedAt: number;
  status: LoadingStatus;
  progress: number | null;
  blocking: boolean;
  error?: unknown;
}

type LoadingUpdate = Partial<Pick<LoadingOperation, 'message' | 'progress' | 'variant'>>;

export interface LoadingHandle {
  readonly state: Signal<LoadingOperation>;
  update(update: LoadingUpdate): void;
  succeed(): void;
  fail(error: unknown): void;
  cancel(): void;
}

function actualProgress(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null;
}

@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly entries = signal<readonly Signal<LoadingOperation>[]>([]);
  private readonly revealed = signal(new Set<string>());
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private nextId = 0;

  readonly operations = computed(() => this.entries().map((entry) => entry()));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      for (const timer of this.timers) clearTimeout(timer);
      this.timers.clear();
    });
  }

  pending(scope: string): Signal<boolean> {
    return computed(() => this.operations().some((operation) => operation.scope === scope));
  }

  active(scope: string): Signal<LoadingOperation | null> {
    return computed(() => {
      const operations = this.operations();
      let latest: LoadingOperation | null = null;
      for (let index = operations.length - 1; index >= 0; index--) {
        const operation = operations[index];
        if (operation.scope !== scope) continue;
        if (operation.blocking) return operation;
        latest ??= operation;
      }
      return latest;
    });
  }

  visible(scope: string): Signal<LoadingOperation | null> {
    const active = this.active(scope);
    return computed(() => (this.revealed().has(scope) ? active() : null));
  }

  start(options: LoadingOptions): LoadingHandle {
    const { scope, type, message, variant, cancelLabel } = options;
    const state = signal<LoadingOperation>({
      id: ++this.nextId,
      scope,
      type,
      message,
      variant,
      startedAt: Date.now(),
      status: 'loading',
      progress: actualProgress(options.progress),
      blocking: options.blocking ?? false,
      cancel: options.cancel ? () => cancel() : undefined,
      cancelLabel,
    });
    const entry = state.asReadonly();
    this.entries.update((entries) => [...entries, entry]);

    const delay = options.visibleAfter ?? LOADING_REVEAL_DELAY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (!this.revealed().has(scope)) {
      if (delay > 0) {
        const scheduled = setTimeout(() => {
          this.timers.delete(scheduled);
          this.revealed.update((scopes) => new Set(scopes).add(scope));
          timer = undefined;
        }, delay);
        timer = scheduled;
        this.timers.add(timer);
      } else {
        this.revealed.update((scopes) => new Set(scopes).add(scope));
      }
    }

    const finish = (status: Exclude<LoadingStatus, 'loading'>, error?: unknown) => {
      if (state().status !== 'loading') return false;
      if (timer !== undefined) {
        clearTimeout(timer);
        this.timers.delete(timer);
      }
      state.update((current) => ({ ...current, status, error, cancel: undefined }));
      this.entries.update((entries) => entries.filter((candidate) => candidate !== entry));
      if (!this.operations().some((operation) => operation.scope === scope)) {
        this.revealed.update((scopes) => {
          const next = new Set(scopes);
          next.delete(scope);
          return next;
        });
      }
      return true;
    };

    const cancel = () => {
      if (finish('cancelled')) options.cancel?.();
    };

    return {
      state: entry,
      update: (update) => {
        if (state().status !== 'loading') return;
        state.update((current) => ({
          ...current,
          ...update,
          progress: 'progress' in update ? actualProgress(update.progress) : current.progress,
        }));
      },
      succeed: () => {
        finish('completed');
      },
      fail: (error) => {
        finish('failed', error);
      },
      cancel,
    };
  }

  async run<T>(
    options: LoadingOptions,
    work: (operation: LoadingHandle) => Promise<T>,
  ): Promise<T> {
    const operation = this.start(options);
    try {
      const result = await work(operation);
      operation.succeed();
      return result;
    } catch (error) {
      operation.fail(error);
      throw error;
    }
  }
}
