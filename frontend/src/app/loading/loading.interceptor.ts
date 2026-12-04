import { DOCUMENT } from '@angular/common';
import {
  HttpContextToken,
  HttpEventType,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { defer, finalize, tap } from 'rxjs';
import { LoadingOptions, LoadingService } from './loading.service';

interface RequestLoading extends LoadingOptions {
  transportProgress?: 'upload' | 'download';
}

// Callers opt in with contextual copy or opt out when a workspace tracks the whole operation.
export const LOADING_REQUEST = new HttpContextToken<RequestLoading | false | null>(() => null);

function requestLoading(request: HttpRequest<unknown>, path: string) {
  const configured = request.context.get(LOADING_REQUEST);
  if (configured !== null) return configured;

  if (request.method === 'POST' && path === '/api/v1/annotations/validate') {
    return {
      scope: 'annotations',
      type: 'validation',
      message: 'Validating engineering annotations…',
      variant: 'inline',
    } satisfies RequestLoading;
  }
  return false;
}

export const loadingInterceptor: HttpInterceptorFn = (request, next) => {
  const document = inject(DOCUMENT);
  const url = new URL(request.url, document.baseURI);
  if (url.origin !== document.location.origin || !url.pathname.startsWith('/api/')) {
    return next(request);
  }
  // The deployment proxy already limits backend reads to two minutes. Apply
  // a similar outer request deadline to direct API connections as well.
  const boundedEndpoint =
    url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/api/tolerance/');
  const outbound =
    boundedEndpoint && request.timeout === undefined
      ? request.clone({ timeout: 125_000 })
      : request;
  const options: RequestLoading | false = requestLoading(request, url.pathname);
  if (!options) return next(outbound);
  const loading = inject(LoadingService);
  return defer(() => {
    const operation = loading.start(options);
    const progressType =
      options.transportProgress === 'upload'
        ? HttpEventType.UploadProgress
        : HttpEventType.DownloadProgress;
    return defer(() => next(outbound)).pipe(
      tap({
        next: (event) => {
          if (event.type === HttpEventType.Response) operation.succeed();
          else if (options.transportProgress && event.type === progressType && event.total) {
            operation.update({ progress: (100 * event.loaded) / event.total });
          }
        },
        complete: () => operation.succeed(),
        error: (error) => operation.fail(error),
      }),
      finalize(() => operation.cancel()),
    );
  });
};
