import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { CadDocumentStore } from '../cad-document/store';
import type { SketchInput, SketchViewport } from '../solid/viewport-controls';
import type { SketchPreview } from '../solid/sketch-previews';
import type { SketchDrawing } from '../solid/sketch-graphics';
import type { SketchEditor } from './sketch-editor';
import type { Point, Sketch } from './model';

export function seedSketch(editor: SketchEditor, edit: (sketch: Sketch) => void) {
  const documents = TestBed.inject(CadDocumentStore);
  documents.editSketch(edit, documents.snapshot(), { name: editor.name, sketch: editor.sketch });
}

export function seedLegacySketch(editor: SketchEditor) {
  localStorage.setItem('t360-sketch', JSON.stringify({ name: editor.name, sketch: editor.sketch }));
}

export function sketchViewportHarness() {
  let zoom = 4;
  let offset: Point = [100, 400];
  const detach = vi.fn();
  const screenToPlane = vi.fn(([x, y]: Point): Point => [
    (x - offset[0]) / zoom, (offset[1] - y) / zoom,
  ]);
  return {
    get pixelsPerUnit() { return zoom; },
    gridStep: 1,
    detach,
    attachSketch: vi.fn((_input: SketchInput) => detach),
    drawActiveSketch: vi.fn((_drawing: SketchDrawing | undefined) => {}),
    drawSketchPreview: vi.fn((_preview: SketchPreview | undefined) => {}),
    setSketchTool: vi.fn(),
    fitSketch: vi.fn(),
    screenToPlane,
    planeToScreen: ([x, y]: Point): Point => [x * zoom + offset[0], offset[1] - y * zoom],
    zoomBy: vi.fn((factor: number, anchor: Point = [400, 300]) => {
      const [x, y] = screenToPlane(anchor);
      zoom *= factor;
      offset = [anchor[0] - x * zoom, anchor[1] + y * zoom];
    }),
    panBy: vi.fn(),
  } satisfies SketchViewport & { detach: typeof detach };
}
