import { DecimalPipe } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { ModelResult, Pick } from './model';

@Component({
  selector: 't360-solid-properties',
  imports: [DecimalPipe],
  templateUrl: './solid-properties.html',
  styleUrl: './solid-properties.scss',
})
export class SolidProperties {
  readonly model = input<ModelResult | null>(null);
  readonly selection = input<Pick | null>(null);

  protected readonly body = computed(() => {
    const model = this.model();
    return model?.features.find((feature) => feature.id === model.display_id);
  });

  protected readonly measure = computed(() => {
    const pick = this.selection();
    const model = this.model();
    if (!model || !pick) return null;
    if (pick.kind === 'face') {
      const face = model.faces.find((face) => face.id === pick.id);
      return face ? { label: 'Selected face area', value: face.area, unit: 'mm²' } : null;
    }
    if (pick.kind === 'edge') {
      const edge = model.edges.find((edge) => edge.id === pick.id);
      return edge ? { label: 'Selected edge length', value: edge.length, unit: 'mm' } : null;
    }
    return null;
  });

  protected readonly solidSelected = computed(() => {
    const pick = this.selection();
    return pick?.kind === 'solid' && pick.id === this.body()?.id;
  });
}
