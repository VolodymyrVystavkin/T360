import { computed, linkedSignal, type Signal } from '@angular/core';

export interface CadWorkspaceEntry {
  readonly mode: 'model' | 'sketch';
}

type SketchCommand = 'start' | 'edit';

type CadWorkspaceView =
  | { mode: 'model' }
  | { mode: 'select-sketch-plane' }
  | { mode: 'sketch'; command?: SketchCommand }
  | { mode: 'feature-configuration' }
  | { mode: 'feature-preview' };

export class CadWorkspaceState {
  private readonly view = linkedSignal((): CadWorkspaceView => ({ mode: this.entry().mode }));
  readonly mode = computed(() => this.view().mode);
  readonly sketchCommand = computed(() => {
    const view = this.view();
    return view.mode === 'sketch' ? view.command : undefined;
  });

  constructor(private readonly entry: Signal<CadWorkspaceEntry>) {}

  selectSketchPlane() {
    this.view.set({ mode: 'select-sketch-plane' });
  }

  chooseXyPlane() {
    if (this.mode() === 'select-sketch-plane') this.openSketch('start');
  }

  openSketch(command?: SketchCommand) {
    this.view.set({ mode: 'sketch', command });
  }

  openModel() {
    this.view.set({ mode: 'model' });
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
