import { Component, input } from '@angular/core';

@Component({
  selector: 't360-landing-footer',
  templateUrl: './landing-footer.html',
  styleUrl: './landing-footer.scss',
})
export class LandingFooter {
  readonly termsUrl = input<string | null>();
}
