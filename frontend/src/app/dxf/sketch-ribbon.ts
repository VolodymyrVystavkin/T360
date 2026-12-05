import { Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CadRibbon, CadRibbonControls, type CadRibbonCommand, type CadRibbonTab } from '../ui/cad-ribbon';
import { type ArcMethod, arcMethods } from './drawing-tools';
import type { SketchTool } from './sketch-workspace';

export interface RibbonState {
  tool: SketchTool;
  busy: boolean;
  saving: boolean;
  canEdit: boolean;
  finished: boolean;
  selectedCount: number;
  selectedGeometry: number;
  arcMethod: ArcMethod;
  construction: boolean;
  grid: boolean;
  dimensionsVisible: boolean;
  annotationSettings: boolean;
}

export type RibbonAction =
  | 'start' | 'edit' | 'finish' | 'cancel' | 'save'
  | 'selectAll' | 'delete' | 'properties' | 'fit' | 'dimensions'
  | 'autoDimensions' | 'dimensionSelected' | 'annotationSettings';

type ToolButton = readonly [tool: SketchTool, label: string, icon: string];

const createTools: readonly ToolButton[] = [
  ['line', 'Line', 'line'],
  ['polyline', 'Polyline', 'polyline'],
  ['rectangle', 'Rectangle', 'rectangle'],
  ['circle', 'Circle', 'circle'],
  ['arc', 'Arc', 'arc'],
  ['centerRectangle', 'Center rectangle', 'rectangle'],
  ['threePointCircle', '3-point circle', 'circle'],
  ['polygon', 'Polygon', 'polyline'],
];
const modifyTools: readonly ToolButton[] = [
  ['move', 'Move', 'pan'],
  ['copy', 'Copy', 'plus'],
  ['rotate', 'Rotate', 'arc'],
  ['scale', 'Scale', 'fit'],
  ['mirror', 'Mirror', 'line'],
  ['pattern', 'Pattern', 'layers'],
  ['offset', 'Offset', 'layers'],
  ['fillet', 'Fillet', 'arc'],
  ['chamfer', 'Chamfer', 'line'],
];
const lineTools: readonly ToolButton[] = [
  ['trim', 'Trim', 'line'],
  ['extend', 'Extend', 'line'],
  ['split', 'Split', 'line'],
];
const dimensionTools: readonly ToolButton[] = [
  ['dimension', 'Dimension', 'dimension'],
  ['diameter', 'Diameter', 'diameter'],
  ['radius', 'Radius', 'radius'],
  ['angular', 'Angular Dimension', 'angular'],
];

/** Presents sketch commands in the same ribbon used by the Model workspace. */
@Component({
  selector: 'sketch-ribbon',
  imports: [FormsModule, CadRibbon, CadRibbonControls],
  templateUrl: './sketch-ribbon.html',
  styleUrl: './sketch-ribbon.scss',
})
export class SketchRibbon {
  readonly state = input.required<RibbonState>();
  readonly integrated = input(false);
  readonly action = output<RibbonAction>();
  readonly toolChange = output<SketchTool>();
  readonly arcChange = output<ArcMethod>();
  readonly constructionChange = output<boolean>();
  readonly gridChange = output<boolean>();
  protected readonly arcMethods = arcMethods;
  protected readonly tabs = computed<readonly CadRibbonTab[]>(() => {
    const state = this.state();
    const integrated = this.integrated();
    const idle = !state.busy;
    const selected = state.selectedCount > 0;
    const manage = 'Sketch · XY';
    const action = (
      group: string, id: RibbonAction, label: string, icon: string,
      enabled = true, tooltip = label,
    ): CadRibbonCommand => ({
      group, id, label, icon, enabled, tooltip, action: () => this.action.emit(id),
    });
    const tool = (group: string, [id, label, icon]: ToolButton, enabled: boolean): CadRibbonCommand => ({
      group, id, label, icon, enabled, tooltip: label, active: state.tool === id,
      action: () => this.toolChange.emit(id),
    });

    return [{
      id: 'sketch',
      label: 'Sketch',
      commands: [
        {
          ...action(manage, 'start', 'Start 2D Sketch', 'plus', idle, 'Start a new XY sketch.'),
          visible: !integrated,
        },
        {
          ...action(manage, 'finish', 'Finish Sketch', 'check', idle,
            integrated ? 'Commit the sketch and return to Model.' : 'Validate and finish this XY sketch.'),
          visible: integrated || !state.finished,
          emphasis: 'primary',
        },
        {
          ...action(manage, 'cancel', 'Cancel Sketch', 'close', true, 'Discard this edit and return to Model.'),
          visible: integrated,
          emphasis: 'secondary',
        },
        {
          ...action(manage, 'save', 'Save Sketch', 'save', idle && !state.saving,
            'Save the sketch and return to Model.'),
          visible: integrated,
        },
        {
          ...action(manage, 'edit', 'Edit Sketch', 'cad', idle, 'Unlock the geometry for editing.'),
          visible: state.finished,
        },
        ...createTools.map((item) => tool('Create', item, state.canEdit)),
        tool('Create', ['continueArc', 'Continue arc', 'arc'], state.canEdit && state.selectedCount === 1),
        tool('Modify', ['select', 'Select', 'select'], idle),
        action('Modify', 'selectAll', 'Select all', 'select', idle, 'Select visible geometry (Ctrl/Cmd+A).'),
        ...modifyTools.map((item) => tool('Modify', item, state.canEdit && selected)),
        ...lineTools.map((item) => tool('Modify', item, state.canEdit)),
        action('Modify', 'delete', 'Delete', 'close', state.canEdit && selected),
        action('Modify', 'properties', 'Properties', 'settings', selected),
        action('Dimension', 'autoDimensions', 'Auto Dimension · All', 'dimension', state.canEdit),
        action(
          'Dimension', 'dimensionSelected', `Auto · Selected (${state.selectedGeometry})`,
          'dimension', state.canEdit && state.selectedGeometry > 0,
        ),
        ...dimensionTools.map((item) => tool('Dimension', item, state.canEdit)),
        {
          ...action('Dimension', 'annotationSettings', 'Annotation Settings', 'settings'),
          active: state.annotationSettings,
        },
        tool('Inspect', ['measure', 'Measure distance', 'measure'], idle),
        tool('Inspect', ['pan', 'Pan', 'pan'], idle),
        action('Inspect', 'fit', 'Fit', 'fit'),
        {
          ...action('Format', 'dimensions', 'Show dimensions', state.dimensionsVisible ? 'eye' : 'hidden'),
          active: state.dimensionsVisible,
        },
      ],
    }];
  });
}
