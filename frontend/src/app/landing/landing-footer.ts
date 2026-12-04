import { Component, input } from '@angular/core';
import { BrandLogo } from '../ui/brand-logo';

@Component({
  selector: 't360-landing-footer',
  imports: [BrandLogo],
  templateUrl: './landing-footer.html',
  styleUrl: './landing-footer.scss',
})
export class LandingFooter {
  readonly termsUrl = input<string | null>();
}
