import { Component, DestroyRef, OnInit, inject, input } from '@angular/core';
import { LoadingOverlay } from './loading-overlay';
import type { LoadingVariant } from './loading-presentation';
import { LoadingService } from './loading.service';

const initializationScope = 'workspace-initialization';

@Component({
  selector: 't360-deferred-loader',
  imports: [LoadingOverlay],
  template: '<t360-loading-overlay [operation]="operation()" [compact]="true" />',
  styles: ':host { display: block; margin: 1rem; }',
})
export class DeferredLoader implements OnInit {
  private readonly loading = inject(LoadingService);
  private readonly destroy = inject(DestroyRef);
  readonly message = input.required<string>();
  readonly variant = input<LoadingVariant>('assembly');
  readonly operation = this.loading.visible(initializationScope);

  ngOnInit() {
    const operation = this.loading.start({
      scope: initializationScope,
      type: 'initialization',
      message: this.message(),
      variant: this.variant(),
    });
    this.destroy.onDestroy(() => operation.cancel());
  }
}
