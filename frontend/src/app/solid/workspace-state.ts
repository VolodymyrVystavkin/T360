import { computed, linkedSignal, type Signal } from '@angular/core';
import { xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';

export interface CadWorkspaceEntry {
  readonly mode: 'model' | 'sketch';
}

type SketchCommand = 'start' | 'edit';

type CadWorkspaceView =
  | { mode: 'model' }
  | { mode: 'inspect' }
  | { mode: 'select-sketch-plane' }
  | { mode: 'sketch'; plane: WorkPlane; command?: SketchCommand }
  | { mode: 'feature-configuration' }
  | { mode: 'feature-preview' };

export class CadWorkspaceState {
  private readonly view = linkedSignal((): CadWorkspaceView => this.entry().mode === 'sketch'
    ? { mode: 'sketch', plane: xyWorkPlane }
    : { mode: 'model' });
  readonly mode = computed(() => this.view().mode);
  readonly sketchPlane = computed(() => {
    const view = this.view();
    return view.mode === 'sketch' ? view.plane : undefined;
  });
  readonly sketchCommand = computed(() => {
    const view = this.view();
    return view.mode === 'sketch' ? view.command : undefined;
  });

  constructor(private readonly entry: Signal<CadWorkspaceEntry>) {}

  selectSketchPlane() {
    this.view.set({ mode: 'select-sketch-plane' });
  }

  choosePlane(plane: WorkPlane) {
    if (this.mode() === 'select-sketch-plane') this.openSketch('start', plane);
  }

  openSketch(command?: SketchCommand, plane = this.sketchPlane() ?? xyWorkPlane) {
    this.view.set({ mode: 'sketch', plane, command });
  }

  openModel() {
    this.view.set({ mode: 'model' });
  }

  inspect() {
    if (this.mode() === 'model') this.view.set({ mode: 'inspect' });
  }

  configureFeature() {
    this.view.set({ mode: 'feature-configuration' });
  }

  previewFeature() {
    if (this.mode() === 'feature-configuration') this.view.set({ mode: 'feature-preview' });
  }

  finishPreview() {
    if (this.mode() === 'feature-preview') this.configureFeature();
  }
}
