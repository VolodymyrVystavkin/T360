import { Component, input } from '@angular/core';
import { BrandLogo } from '../ui/brand-logo';
import { EngineeringLoader } from './engineering-loader';
import { LoadingPresentation } from './loading-presentation';
import { ProgressIndicator } from './progress-indicator';

@Component({
  selector: 't360-global-loader',
  imports: [BrandLogo, EngineeringLoader, ProgressIndicator],
  templateUrl: './global-loader.html',
  styleUrl: './global-loader.scss',
})
export class GlobalLoader {
  readonly operation = input<LoadingPresentation | null>(null);
}
