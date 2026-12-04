import { MonoTypeOperatorFunction, Subject, defer, finalize, takeUntil, tap } from 'rxjs';
import { LoadingOptions, LoadingService } from './loading.service';

/**
 * Track a workspace request from subscription through teardown. Closing the
 * request discards its response even if the server has already started work.
 */
export function trackLoading<T>(
  loading: LoadingService,
  options: Omit<LoadingOptions, 'cancel' | 'cancelLabel'>,
  onStop?: () => void,
): MonoTypeOperatorFunction<T> {
  return (source) =>
    defer(() => {
      const stop = new Subject<void>();
      const trigger = onStop ? globalThis.document?.activeElement : null;
      let finished = false;
      const handle = loading.start({
        ...options,
        cancel: onStop
          ? () => {
              if (finished) return;
              const operationHadFocus =
                trigger?.ownerDocument.activeElement?.closest('t360-loading-overlay');
              stop.next();
              onStop();
              if (operationHadFocus && trigger instanceof HTMLElement) {
                const document = trigger.ownerDocument;
                document.defaultView?.requestAnimationFrame?.(() => {
                  if (trigger.isConnected && document.activeElement === document.body) {
                    trigger.focus({ preventScroll: true });
                  }
                });
              }
            }
          : undefined,
        cancelLabel: onStop ? 'Stop waiting' : undefined,
      });
      return source.pipe(
        tap({
          complete: () => {
            finished = true;
            handle.succeed();
          },
          error: (error: unknown) => {
            finished = true;
            handle.fail(error);
          },
        }),
        takeUntil(stop),
        finalize(() => {
          stop.complete();
          if (!finished) {
            finished = true;
            handle.cancel();
          }
        }),
      );
    });
}
