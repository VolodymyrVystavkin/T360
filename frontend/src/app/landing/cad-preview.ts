import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { UiIcon } from '../ui/icon';
import type { renderCadPreview } from './cad-preview-renderer';

type Preview = ReturnType<typeof renderCadPreview>;

@Component({
  selector: 't360-cad-preview',
  imports: [UiIcon],
  templateUrl: './cad-preview.html',
  styleUrl: './cad-preview.scss',
})
export class CadPreview {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly toggle = viewChild.required<ElementRef<HTMLButtonElement>>('toggle');
  private readonly destroy = inject(DestroyRef);

  private preview?: Preview;
  private request?: AbortController;

  readonly loading = signal(false);
  readonly active = signal(false);
  readonly unavailable = signal(false);

  constructor() {
    this.destroy.onDestroy(() => this.stop());
  }

  async toggleOrbit() {
    if (this.active()) {
      this.stop();
      return;
    }
    if (this.loading() || this.unavailable()) return;

    this.loading.set(true);
    const request = new AbortController();
    this.request = request;
    try {
      const [module, response] = await Promise.all([
        import('./cad-preview-renderer'),
        fetch('landing/hero-bearing.mesh.bin', { signal: request.signal }),
      ]);
      if (!response.ok) throw new Error('Model unavailable');
      const mesh = await response.arrayBuffer();
      if (request.signal.aborted) return;

      this.preview = module.renderCadPreview(
        this.canvas().nativeElement,
        module.decodeCadMesh(mesh),
        () => {
          this.stop();
          this.unavailable.set(true);
          this.toggle().nativeElement.focus();
        },
      );
      this.active.set(true);
      // The canvas already has a layout box while the poster covers it.
      this.canvas().nativeElement.focus();
    } catch {
      if (!request.signal.aborted) this.unavailable.set(true);
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.loading.set(false);
      }
    }
  }

  reset() {
    this.preview?.reset();
  }

  private stop() {
    this.request?.abort();
    this.request = undefined;
    this.preview?.dispose();
    this.preview = undefined;
    this.active.set(false);
    this.loading.set(false);
  }
}
