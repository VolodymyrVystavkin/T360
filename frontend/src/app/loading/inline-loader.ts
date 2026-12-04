import { Component, input } from '@angular/core';

@Component({
  selector: 't360-inline-loader',
  template: '@if (active()) { <span class="ring"></span> }',
  styleUrl: './inline-loader.scss',
  host: { 'aria-hidden': 'true' },
})
export class InlineLoader {
  readonly active = input(true);
}
