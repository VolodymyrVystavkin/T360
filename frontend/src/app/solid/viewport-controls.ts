import type { Observable } from 'rxjs';
import type { Point } from '../dxf/model';
import type { Vector } from './model';
import type { NavigationFrame } from './view-orientations';

export type ViewportInteraction = 'model' | 'sketch';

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

export interface SketchViewportFrame {
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  readonly pixelsPerUnit: number;
  readonly center: Point;
}

/** Screen points use viewport-local CSS pixels and plane points use the sketch's drawing units. */
export interface SketchViewport {
  readonly sketchSurface: HTMLDivElement;
  readonly sketchFrames: Observable<SketchViewportFrame>;
  readonly unavailable: () => boolean;
  planeToScreen(point: Point): Point;
  screenToPlane(point: Point): Point | null;
  zoomBy(factor: number, anchor?: Point): void;
  panBy(delta: Point): void;
  fitSketch(bounds?: { minimum: Point; maximum: Point }, units?: string | null): void;
}
