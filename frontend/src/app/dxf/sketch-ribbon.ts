import { Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { UiIcon } from '../ui/icon';
import { ArcMethod, arcMethods } from './drawing-tools';
import { SketchTool } from './sketch-workspace';

export interface RibbonState {
  tool: SketchTool;
  busy: boolean;
  canEdit: boolean;
  finished: boolean;
  selectedCount: number;
  arcMethod: ArcMethod;
  construction: boolean;
  grid: boolean;
  dimensionsVisible: boolean;
}
export type RibbonAction =
  'start' | 'edit' | 'finish' | 'selectAll' | 'delete' | 'properties' | 'fit' | 'dimensions';

/** Presentation only: the existing editor owns geometry, history and tool state. */
@Component({
  selector: 'sketch-ribbon',
  imports: [FormsModule, UiIcon],
  templateUrl: './sketch-ribbon.html',
  styleUrl: './sketch-ribbon.scss',
})
export class SketchRibbon {
  state = input.required<RibbonState>();
  action = output<RibbonAction>();
  toolChange = output<string>();
  arcChange = output<ArcMethod>();
  constructionChange = output<boolean>();
  gridChange = output<boolean>();
  arcMethods = arcMethods;
}
