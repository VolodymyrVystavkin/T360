import { Component, computed, input, output } from '@angular/core';
import { CadRibbon, type CadRibbonCommand, type CadRibbonTab } from '../ui/cad-ribbon';
import type { SketchTool } from './sketch-workspace';

export interface RibbonState {
  tool: SketchTool;
  busy: boolean;
  saving: boolean;
  canEdit: boolean;
  finished: boolean;
  selectedCount: number;
  selectedGeometry: number;
  construction: boolean;
  grid: boolean;
  dimensionsVisible: boolean;
  annotationSettings: boolean;
  browserOpen: boolean;
  propertiesOpen: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasUnits: boolean;
  importInEditor: boolean;
}

export type RibbonAction =
  | 'start' | 'edit' | 'finish' | 'cancel' | 'save'
  | 'selectAll' | 'delete' | 'properties' | 'fit' | 'dimensions'
  | 'autoDimensions' | 'dimensionSelected' | 'annotationSettings'
  | 'construction' | 'grid' | 'browser' | 'inspector'
  | 'undo' | 'redo' | 'restore' | 'importDxf' | 'exportDxf' | 'analyze';

type ToolButton = readonly [tool: SketchTool, label: string, icon: string];
type CommandPresentation = Partial<Pick<CadRibbonCommand, 'group' | 'menu' | 'active' | 'emphasis' | 'visible' | 'tooltip'>>;

const createTools: readonly ToolButton[] = [
  ['line', 'Line', 'line'],
  ['rectangle', 'Rectangle', 'rectangle'],
  ['circle', 'Circle', 'circle'],
  ['arc', 'Arc', 'arc'],
];
const otherShapes: readonly ToolButton[] = [
  ['polyline', 'Polyline', 'polyline'],
  ['centerRectangle', 'Center rectangle', 'rectangle'],
  ['threePointCircle', '3-point circle', 'circle'],
  ['polygon', 'Polygon', 'polyline'],
];
const transforms: readonly ToolButton[] = [
  ['move', 'Move', 'pan'],
  ['copy', 'Copy', 'plus'],
  ['rotate', 'Rotate', 'arc'],
  ['scale', 'Scale', 'fit'],
  ['mirror', 'Mirror', 'line'],
  ['pattern', 'Pattern', 'layers'],
];
const cornerTools: readonly ToolButton[] = [
  ['offset', 'Offset', 'layers'],
  ['fillet', 'Fillet', 'arc'],
  ['chamfer', 'Chamfer', 'line'],
];
const lineTools: readonly ToolButton[] = [
  ['trim', 'Trim', 'line'],
  ['extend', 'Extend', 'line'],
  ['split', 'Split', 'line'],
];
const alternateDimensions: readonly ToolButton[] = [
  ['diameter', 'Diameter', 'diameter'],
  ['radius', 'Radius', 'radius'],
  ['angular', 'Angular Dimension', 'angular'],
];

@Component({
  selector: 'sketch-ribbon',
  imports: [CadRibbon],
  template: '<t360-cad-ribbon [tabs]="tabs()" [actions]="workspaceActions()" />',
})
export class SketchRibbon {
  readonly state = input.required<RibbonState>();
  readonly action = output<RibbonAction>();
  readonly toolChange = output<SketchTool>();

  protected readonly workspaceActions = computed<readonly CadRibbonCommand[]>(() => {
    const state = this.state();
    return [
      this.command('edit', 'Edit Sketch', 'cad', !state.busy, {
        visible: state.finished,
        tooltip: 'Unlock the geometry for editing.',
      }),
      this.command('save', 'Save Sketch', 'save', !state.busy && !state.saving, {
        emphasis: 'secondary',
        tooltip: 'Apply the sketch edits and save the open project when one is active.',
      }),
      this.command('cancel', 'Cancel Sketch', 'close', true, {
        emphasis: 'secondary',
        tooltip: 'Discard this edit and return to Model.',
      }),
      this.command('finish', 'Finish Sketch', 'check', !state.busy, {
        emphasis: 'primary',
        tooltip: 'Apply the sketch edits in this tab and return to Model.',
      }),
    ];
  });

  protected readonly tabs = computed<readonly CadRibbonTab[]>(() => {
    const state = this.state();
    const idle = !state.busy;
    const selected = state.selectedCount > 0;
    const action = this.command.bind(this);
    const tool = (group: string, [id, label, icon]: ToolButton, enabled: boolean, menu?: string): CadRibbonCommand => ({
      group, menu, id, label, icon, enabled, tooltip: label, active: state.tool === id,
      action: () => this.toolChange.emit(id),
    });
    const modify = { group: 'Edit', menu: 'Modify' };
    const history = { group: 'Edit', menu: 'History' };
    const annotate = { group: 'Annotate', menu: 'Annotations' };
    const view = { group: 'Utilities', menu: 'View' };
    const drawing = { group: 'Utilities', menu: 'Drawing' };

    return [{
      id: 'sketch',
      label: 'Sketch',
      commands: [
        ...createTools.map((item) => tool('Create', item, state.canEdit)),
        ...otherShapes.map((item) => tool('Create', item, state.canEdit, 'More shapes')),
        tool('Create', ['continueArc', 'Continue arc', 'arc'], state.canEdit && state.selectedCount === 1, 'More shapes'),
        action('construction', 'Construction', 'line', state.canEdit, {
          group: 'Create', menu: 'More shapes', active: state.construction,
        }),
        tool('Edit', ['select', 'Select', 'select'], idle),
        ...transforms.map((item) => tool('Edit', item, state.canEdit && selected, 'Transform')),
        ...cornerTools.map((item) => tool('Edit', item, state.canEdit && selected, 'Modify')),
        ...lineTools.map((item) => tool('Edit', item, state.canEdit, 'Modify')),
        action('selectAll', 'Select all', 'select', idle, { ...modify, tooltip: 'Select visible geometry (Ctrl/Cmd+A).' }),
        action('delete', 'Delete', 'close', state.canEdit && selected, modify),
        action('properties', 'Selection properties', 'settings', selected, modify),
        action('undo', 'Undo', 'undo', state.canUndo, { ...history, tooltip: 'Undo (Ctrl/Cmd+Z).' }),
        action('redo', 'Redo', 'redo', state.canRedo, { ...history, tooltip: 'Redo (Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z).' }),
        action('restore', 'Restore', 'fit', idle, history),
        tool('Annotate', ['dimension', 'Dimension', 'dimension'], state.canEdit),
        ...alternateDimensions.map((item) => tool('Annotate', item, state.canEdit, 'Annotations')),
        action('autoDimensions', 'Auto Dimension · All', 'dimension', state.canEdit, annotate),
        action('dimensionSelected', `Auto · Selected (${state.selectedGeometry})`, 'dimension',
          state.canEdit && state.selectedGeometry > 0, annotate),
        action('dimensions', 'Show dimensions', state.dimensionsVisible ? 'eye' : 'hidden', true, {
          ...annotate, active: state.dimensionsVisible,
        }),
        action('annotationSettings', 'Annotation settings', 'settings', true, {
          ...annotate, active: state.annotationSettings,
        }),
        tool('Utilities', ['measure', 'Measure distance', 'measure'], idle, 'View'),
        tool('Utilities', ['pan', 'Pan', 'pan'], idle, 'View'),
        action('fit', 'Fit', 'fit', true, view),
        action('grid', 'Sketch grid', 'eye', true, { ...view, active: state.grid }),
        action('browser', 'Tools & layers', 'layers', true, { ...view, active: state.browserOpen }),
        action('inspector', 'Properties panel', 'settings', true, { ...view, active: state.propertiesOpen }),
        action('analyze', 'Analyze Tolerances', 'analysis', idle, drawing),
        action('importDxf', 'Import DXF', 'import', idle, { ...drawing, visible: state.importInEditor }),
        action('exportDxf', 'Export DXF', 'export', idle && state.hasUnits, drawing),
      ],
    }];
  });

  private command(id: RibbonAction, label: string, icon: string, enabled: boolean, extras: CommandPresentation): CadRibbonCommand {
    return { id, label, icon, enabled, tooltip: label, action: () => this.action.emit(id), ...extras };
  }
}
