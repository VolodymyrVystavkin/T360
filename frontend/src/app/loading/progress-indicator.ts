import { Component, computed, input } from '@angular/core';

@Component({
  selector: 't360-progress-indicator',
  templateUrl: './progress-indicator.html',
  styleUrl: './progress-indicator.scss',
})
export class ProgressIndicator {
  readonly progress = input<number | null | undefined>(null);
  readonly label = input('Loading progress');

  readonly percent = computed(() => {
    const value = this.progress();
    return value != null && Number.isFinite(value) && value >= 0 && value <= 100
      ? Math.floor(value)
      : null;
  });
}
