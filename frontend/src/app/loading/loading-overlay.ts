import { Component, input } from '@angular/core';
import { EngineeringLoader } from './engineering-loader';
import { LoadingPresentation } from './loading-presentation';
import { ProgressIndicator } from './progress-indicator';

@Component({
  selector: 't360-loading-overlay',
  imports: [EngineeringLoader, ProgressIndicator],
  templateUrl: './loading-overlay.html',
  styleUrl: './loading-overlay.scss',
  host: { '[class.compact]': 'compact()' },
})
export class LoadingOverlay {
  readonly operation = input<LoadingPresentation | null>(null);
  readonly compact = input(false);
  readonly cancelLabel = input('Cancel');
}
