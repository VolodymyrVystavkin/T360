import { Component, input } from '@angular/core';

export type FigureKind = 'sketch' | 'model' | 'analysis' | 'gdt' | 'compare';

@Component({
  selector: 't360-engineering-figure',
  templateUrl: './engineering-figure.html',
  styleUrl: './engineering-figure.scss',
})
export class EngineeringFigure {
  readonly kind = input.required<FigureKind>();

  // Recorded from T360's seeded two-term example, with 20,000 samples and seed 42.
  readonly histogram = [
    57, 141, 206, 329, 440, 483, 588, 695, 759, 871, 950, 993, 1096, 1201, 1251, 1273, 1186, 1118,
    1012, 918, 796, 731, 645, 580, 512, 411, 331, 231, 140, 56,
  ];
}
