import { Component, input } from '@angular/core';
import { BrandLogo } from '../ui/brand-logo';
import { InlineLoader } from './inline-loader';
import { LoadingVariant } from './loading-presentation';

@Component({
  selector: 't360-engineering-loader',
  imports: [BrandLogo, InlineLoader],
  templateUrl: './engineering-loader.html',
  styleUrl: './engineering-loader.scss',
  host: { 'aria-hidden': 'true' },
})
export class EngineeringLoader {
  readonly variant = input<LoadingVariant>('assembly');
}
