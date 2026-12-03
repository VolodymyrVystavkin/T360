import { DOCUMENT } from '@angular/common';
import {
  HttpErrorResponse,
  HttpEventType,
  HttpInterceptorFn,
  HttpXsrfTokenExtractor,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, tap, throwError } from 'rxjs';
import { AccountSession, errorCode, PROTECTED_REQUEST } from './session';

function needsSession(path: string) {
  return (
    path.startsWith('/api/tolerance/') ||
    path.startsWith('/api/v1/') ||
    path === '/api/users/me' ||
    path.startsWith('/api/users/me/')
  );
}

function changedSession(url: string) {
  return new HttpErrorResponse({
    url,
    status: 401,
    statusText: 'Session changed',
    error: { detail: { code: 'session_changed', message: 'The account changed during this request.' } },
  });
}

export const protectedApiInterceptor: HttpInterceptorFn = (request, next) => {
  const document = inject(DOCUMENT);
  const url = new URL(request.url, document.baseURI);
  if (url.origin !== document.location.origin || !url.pathname.startsWith('/api/')) {
    return next(request);
  }

  const session = inject(AccountSession);
  const xsrf = inject(HttpXsrfTokenExtractor);
  const binding = needsSession(url.pathname) || request.context.get(PROTECTED_REQUEST)
    ? session.requestBinding()
    : null;
  const boundRequest = binding?.accountId
    ? request.clone({ setHeaders: { 'X-T360-Account': binding.accountId } })
    : request;

  return next(boundRequest).pipe(
    catchError((error: unknown) => {
      if (errorCode(error) !== 'csrf_failed' || request.method === 'GET' || request.method === 'HEAD') {
        return throwError(() => error);
      }
      return from(session.loadConfig()).pipe(
        switchMap(() => {
          if (binding && !session.matchesBinding(binding)) {
            return throwError(() => changedSession(request.url));
          }
          // Angular has already applied its XSRF interceptor to the original request.
          const token = xsrf.getToken();
          return token
            ? next(boundRequest.clone({ setHeaders: { 'X-XSRF-TOKEN': token } }))
            : throwError(() => error);
        }),
      );
    }),
    tap({
      next: (event) => {
        if (binding && event.type === HttpEventType.Response && !session.matchesBinding(binding)) {
          throw changedSession(request.url);
        }
      },
      error: (error: unknown) => {
        if (binding && error instanceof HttpErrorResponse) session.protectedRequestFailed(binding, error);
      },
    }),
  );
};
