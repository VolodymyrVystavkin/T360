import { Component, computed, input, output } from '@angular/core';
import { UiIcon } from '../ui/icon';
import { ModelResult, SolidFeature, operations } from './model';

@Component({
  selector: 't360-model-browser',
  imports: [UiIcon],
  templateUrl: './model-browser.html',
  styleUrl: './model-browser.scss',
})
export class SolidModelBrowser {
  readonly drawingName = input<string | null>(null);
  readonly features = input<readonly SolidFeature[]>([]);
  readonly model = input<ModelResult | null>(null);
  readonly busy = input(false);
  readonly featureSelected = output<string>();
  readonly removeLastFeature = output<void>();
  readonly openSketch = output<void>();

  protected readonly featureNames = operations;
  protected readonly displayedFeature = computed(() => {
    const model = this.model();
    return model?.drawing_id ? model.display_id : null;
  });
  protected readonly importedStep = computed(() => this.model()?.drawing_id === null);
}
