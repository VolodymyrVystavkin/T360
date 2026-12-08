import { Component, computed, input, output, signal } from '@angular/core';
import type { DocumentFeature, DocumentSketch } from '../cad-document/model';
import { principalWorkPlanes, xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';
import { UiIcon } from '../ui/icon';
import { ModelResult, isImportedStep, operations } from './model';

@Component({
  selector: 't360-model-browser',
  imports: [UiIcon],
  templateUrl: './model-browser.html',
  styleUrl: './model-browser.scss',
})
export class SolidModelBrowser {
  readonly partName = input('CAD part');
  readonly sketches = input<readonly DocumentSketch[]>([]);
  readonly activeSketchId = input<string | null>(null);
  readonly features = input<readonly DocumentFeature[]>([]);
  readonly canStart = input(true);
  readonly canChoosePlane = input(true);
  readonly editablePlanes = input<readonly WorkPlane[]>([xyWorkPlane]);
  readonly previewPlane = input<WorkPlane>();
  readonly model = input<ModelResult | null>(null);
  readonly busy = input(false);
  readonly featureSelected = output<string>();
  readonly removeLastFeature = output<void>();
  readonly sketchSelected = output<string>();
  readonly startSketch = output<void>();
  readonly originPlaneSelected = output<WorkPlane>();
  readonly editSketch = output<string>();
  readonly renameSketch = output<{ id: string; name: string }>();
  readonly sketchVisibilityChanged = output<{ id: string; visible: boolean }>();
  readonly duplicateSketch = output<string>();
  readonly deleteSketch = output<string>();

  protected readonly featureNames = operations;
  protected readonly workPlanes = principalWorkPlanes;
  protected readonly displayedFeature = computed(() => this.importedStep() ? null : this.model()?.display_id);
  protected readonly importedStep = computed(() => isImportedStep(this.model()));
  protected readonly selected = computed(() => this.sketches().find(({ sketch }) => sketch.drawing_id === this.activeSketchId()));
  protected readonly usedBy = computed(() => this.features().flatMap(({ sketch_id, recipe }, index) =>
    sketch_id === this.activeSketchId() ? [this.featureNames[recipe.kind] + ' ' + (index + 1)] : [],
  ));
  protected readonly renaming = signal<string | null>(null);

  protected sketchName(id: string) {
    return this.sketches().find(({ sketch }) => sketch.drawing_id === id)?.name ?? '';
  }

  protected applyName(id: string, value: string) {
    const name = value.trim();
    if (name) this.renameSketch.emit({ id, name });
    this.renaming.set(null);
  }
}
