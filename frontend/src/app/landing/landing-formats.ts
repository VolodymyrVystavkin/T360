import { Component } from '@angular/core';

@Component({
  selector: 't360-landing-formats',
  templateUrl: './landing-formats.html',
  styleUrl: './landing-formats.scss',
})
export class LandingFormats {
  readonly formats = [
    {
      name: 'DXF',
      open: 'Supported 2D entities into Sketch',
      save: 'Sketch geometry and supported dimensions',
    },
    { name: 'STEP / STP', open: 'Solid inspection', save: 'Solids generated in T360 as STEP' },
    { name: 'CSV', open: '', save: 'Manual stack and geometry-study reports' },
    {
      name: 'JSON',
      open: 'Native T360 sketches',
      save: 'Native sketches, analysis results and saved studies',
    },
    {
      name: 'T360 project',
      open: 'Open a saved account project',
      save: 'Save drawings, feature history and studies to your account',
    },
  ];
}
