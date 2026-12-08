import { computed, linkedSignal, type Signal } from '@angular/core';
import type { WorkPlane } from '../cad-document/work-plane';

export interface CadWorkspaceEntry {
  readonly mode: 'model' | 'sketch';
  readonly sketchId?: string;
}

type CadWorkspaceView =
  | { mode: 'model' }
  | { mode: 'inspect' }
  | { mode: 'select-sketch-plane'; preview?: WorkPlane }
  | { mode: 'sketch'; plane: WorkPlane }
  | { mode: 'feature-configuration' }
  | { mode: 'feature-preview' };

export class CadWorkspaceState {
  private readonly view = linkedSignal<CadWorkspaceEntry, CadWorkspaceView>({
    source: () => this.entry(),
    computation: () => ({ mode: 'model' }),
  });
  readonly mode = computed(() => this.view().mode);
  readonly sketchPlane = computed(() => {
    const view = this.view();
    return view.mode === 'sketch' ? view.plane : undefined;
  });
  readonly previewPlane = computed(() => {
    const view = this.view();
    return view.mode === 'select-sketch-plane' ? view.preview : undefined;
  });

  constructor(private readonly entry: Signal<CadWorkspaceEntry>) {}

  selectSketchPlane(preview?: WorkPlane) {
    this.view.set({ mode: 'select-sketch-plane', preview });
  }

  openSketch(plane: WorkPlane) {
    this.view.set({ mode: 'sketch', plane });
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
