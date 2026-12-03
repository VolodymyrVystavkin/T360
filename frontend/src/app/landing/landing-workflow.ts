import { Component, ElementRef, inject, signal } from '@angular/core';
import { EngineeringFigure, FigureKind } from './engineering-figure';

@Component({
  selector: 't360-landing-workflow',
  imports: [EngineeringFigure],
  templateUrl: './landing-workflow.html',
  styleUrl: './landing-workflow.scss',
})
export class LandingWorkflow {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly active = signal(0);
  readonly stages: readonly { label: string; title: string; text: string; figure: FigureKind }[] = [
    {
      label: 'Design',
      title: 'Start with the geometry.',
      text: 'Sketch an outline and locate the features that matter. Use constraints and driving dimensions to control how the design can change.',
      figure: 'sketch',
    },
    {
      label: 'Define',
      title: 'Make the requirement explicit.',
      text: 'Identify the dimensions, datum references and permissible deviations that describe the part. Assign nominal values and tolerance bounds to the dimensions in your study.',
      figure: 'gdt',
    },
    {
      label: 'Analyze',
      title: 'Evaluate the effect of variation.',
      text: 'Build a signed stack or run a geometry-aware study. Compare the engineering limits with worst-case bounds, RSS and reproducible Monte Carlo results.',
      figure: 'analysis',
    },
    {
      label: 'Optimize',
      title: 'Compare a design change.',
      text: 'Adjust the hole position or revisit a tolerance, then run the study again. In this plate example, centering the hole increases the minimum clearance from 16 to 20 mm.',
      figure: 'compare',
    },
  ];

  moveFocus(event: KeyboardEvent, index: number) {
    const last = this.stages.length - 1;
    const next = {
      ArrowRight: (index + 1) % this.stages.length,
      ArrowLeft: (index + last) % this.stages.length,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.active.set(next);
    this.element.nativeElement.querySelector<HTMLElement>(`#workflow-tab-${next}`)?.focus();
  }
}
