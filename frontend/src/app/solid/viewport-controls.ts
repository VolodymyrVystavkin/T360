import type { Point } from '../dxf/model';
import type { SketchTool } from '../dxf/sketch-workspace';
import type { Vector } from './model';
import type { NavigationFrame } from './view-orientations';
import type { SketchDrawing } from './sketch-graphics';
import type { SketchPreview } from './sketch-previews';

export type ViewportInteraction = 'model' | 'select-sketch-plane' | 'sketch';

/** Camera and target positions use world millimeters, independent of the mesh render origin. */
export interface ViewportCameraState {
  readonly position: Vector;
  readonly target: Vector;
  readonly rotation: readonly [number, number, number, number];
  readonly frame: NavigationFrame;
  readonly orthographic: boolean;
  readonly halfHeight: number;
  readonly zoom: number;
  readonly near: number;
  readonly far: number;
}

export interface SketchPointer {
  point: Point;
  entityId?: string;
  annotationId?: string;
  button?: number;
  shiftKey?: boolean;
  background?: boolean;
}

export interface SketchInput {
  click(pointer: SketchPointer): void;
  pointerDown(pointer: SketchPointer): void;
  pointerMove(pointer: SketchPointer): void;
  pointerUp(pointer: SketchPointer): void;
  pointerLeave(): void;
  contextMenu(event: MouseEvent): void;
}

/** Screen points use viewport-local CSS pixels and plane points use the sketch's drawing units. */
export interface SketchViewport {
  readonly pixelsPerUnit: number;
  readonly gridStep: number;
  attachSketch(input: SketchInput): () => void;
  setSketchTool(tool: SketchTool): void;
  drawActiveSketch(drawing: SketchDrawing | undefined): void;
  drawSketchPreview(preview: SketchPreview | undefined): void;
  planeToScreen(point: Point): Point;
  screenToPlane(point: Point): Point | null;
  zoomBy(factor: number, anchor?: Point): void;
  panBy(delta: Point): void;
  fitSketch(bounds?: { minimum: Point; maximum: Point }, units?: string | null): void;
}
