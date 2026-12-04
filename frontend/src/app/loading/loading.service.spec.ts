import {
  HttpClient,
  HttpContext,
  HttpEventType,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOADING_REQUEST, loadingInterceptor } from './loading.interceptor';
import { LOADING_REVEAL_DELAY, LoadingOptions, LoadingService } from './loading.service';

const sketch: LoadingOptions = {
  scope: 'sketch',
  type: 'import',
  message: 'Reading DXF…',
  variant: 'sketch',
};

describe('LoadingService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('suppresses a short indicator and removes its pending reveal timer', () => {
    const loading = TestBed.inject(LoadingService);
    const pending = loading.pending('sketch');
    const visible = loading.visible('sketch');
    const operation = loading.start(sketch);

    expect(pending()).toBe(true);
    expect(visible()).toBeNull();
    operation.succeed();
    vi.advanceTimersByTime(LOADING_REVEAL_DELAY);

    expect(visible()).toBeNull();
    expect(pending()).toBe(false);
    expect(operation.state().status).toBe('completed');
  });

  it('keeps overlapping work visible and gives blocking work precedence within its own scope', () => {
    const loading = TestBed.inject(LoadingService);
    const visible = loading.visible('sketch');
    const first = loading.start({ ...sketch, blocking: true });
    vi.advanceTimersByTime(LOADING_REVEAL_DELAY);
    const second = loading.start({ ...sketch, message: 'Exporting DXF…' });
    const unrelated = loading.start({ ...sketch, scope: 'projects', visibleAfter: 0 });

    expect(visible()?.id).toBe(first.state().id);
    expect(first.state().id).not.toBe(second.state().id);
    first.succeed();
    expect(visible()?.id).toBe(second.state().id);
    second.succeed();
    expect(visible()).toBeNull();
    expect(loading.operations()).toEqual([unrelated.state()]);
    unrelated.succeed();
  });

  it('uses only valid measured percentages and ignores updates after cancellation', () => {
    const loading = TestBed.inject(LoadingService);
    const cancel = vi.fn();
    const operation = loading.start({ ...sketch, visibleAfter: 0, cancel });
    const visible = loading.visible('sketch');

    expect(visible()?.progress).toBeNull();
    operation.update({ progress: 37.5 });
    expect(visible()?.progress).toBe(37.5);
    operation.update({ progress: Number.NaN });
    expect(visible()?.progress).toBeNull();

    visible()?.cancel?.();
    operation.cancel();
    operation.succeed();
    operation.update({ progress: 100 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(visible()).toBeNull();
    expect(operation.state()).toMatchObject({ status: 'cancelled', progress: null });
  });

  it('rethrows a failed operation and clears its active state', async () => {
    const loading = TestBed.inject(LoadingService);
    const failure = new Error('Invalid DXF');
    const work = vi.fn(async () => {
      throw failure;
    });
    await expect(loading.run(sketch, work)).rejects.toBe(failure);
    expect(loading.operations()).toEqual([]);
  });
});

describe('loadingInterceptor', () => {
  const path = '/api/v1/annotations/validate';

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([loadingInterceptor])),
        provideHttpClientTesting(),
      ],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('tracks separate requests through success, failure, timeout, and unsubscription', async () => {
    const http = TestBed.inject(HttpClient);
    const requests = TestBed.inject(HttpTestingController);
    const loading = TestBed.inject(LoadingService);
    const pending = loading.pending('annotations');
    const successful = firstValueFrom(http.post(path, {}));
    const failed = firstValueFrom(http.post(path, {})).catch((error) => error.status);
    const timedOut = firstValueFrom(http.post(path, {})).catch((error) => error.status);
    const cancelled = http.post(path, {}).subscribe();
    const [successRequest, failureRequest, timeoutRequest, cancelledRequest] = requests.match(path);

    expect(loading.operations()).toHaveLength(4);
    cancelled.unsubscribe();
    expect(cancelledRequest.cancelled).toBe(true);
    failureRequest.flush({}, { status: 422, statusText: 'Invalid input' });
    timeoutRequest.error(new ProgressEvent('timeout'));
    expect(await failed).toBe(422);
    expect(await timedOut).toBe(0);
    expect(pending()).toBe(true);

    successRequest.flush({ valid: true });
    expect(await successful).toEqual({ valid: true });
    expect(pending()).toBe(false);
  });

  it('leaves a silent refresh, health checks, and explicitly excluded requests untracked', () => {
    const http = TestBed.inject(HttpClient);
    const requests = TestBed.inject(HttpTestingController);
    http.get('/api/auth/me').subscribe();
    http.get('/api/health').subscribe();
    http.post(path, {}, { context: new HttpContext().set(LOADING_REQUEST, false) }).subscribe();

    expect(TestBed.inject(LoadingService).operations()).toEqual([]);
    requests.expectOne('/api/auth/me').flush({});
    requests.expectOne('/api/health').flush({});
    requests.expectOne(path).flush({});
  });

  it('uses HTTP progress events only when a caller opts into a known transport stage', () => {
    const http = TestBed.inject(HttpClient);
    const requests = TestBed.inject(HttpTestingController);
    const visible = TestBed.inject(LoadingService).visible('sketch');
    const context = new HttpContext().set(LOADING_REQUEST, {
      ...sketch,
      visibleAfter: 0,
      transportProgress: 'upload',
    });
    http.post('/api/v1/drawings/import-dxf', 'DXF', { context, reportProgress: true }).subscribe();
    const request = requests.expectOne('/api/v1/drawings/import-dxf');
    request.event({ type: HttpEventType.UploadProgress, loaded: 3 });
    expect(visible()?.progress).toBeNull();
    request.event({ type: HttpEventType.UploadProgress, loaded: 3, total: 12 });
    expect(visible()?.progress).toBe(25);
    request.flush({});
    expect(visible()).toBeNull();
  });
});
