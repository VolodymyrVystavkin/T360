import { Component, input } from '@angular/core';
import { BRAND_NAME } from './brand';

@Component({
  selector: 't360-brand-logo',
  template: `
    <span class="brand-lockup" [class.brand-lockup-stacked]="stacked()" [style.--logo-size.px]="size()">
      <span class="logo-mark" aria-hidden="true">T</span>
      @switch (variant()) {
        @case ('full') {
          <span class="brand-wordmark">Tolerance <strong>360</strong></span>
        }
        @case ('short') {
          <span class="brand-wordmark brand-wordmark-short">{{ name }}</span>
        }
        @case ('mark') {
          <span class="sr-only">{{ name }}</span>
        }
      }
    </span>
  `,
  styles: ':host { display: inline-flex; flex: none; }',
})
export class BrandLogo {
  readonly size = input<number | null>(null);
  readonly variant = input<'short' | 'full' | 'mark'>('full');
  readonly stacked = input(false);
  readonly name = BRAND_NAME;
}
