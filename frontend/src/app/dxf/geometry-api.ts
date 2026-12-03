import { HttpErrorResponse } from '@angular/common/http';
import { Point } from './model';

export const measurementLabels = {
  boundary_clearance: 'Circle to profile',
  circle_clearance: 'Circle to circle clearance',
  circle_to_line: 'Circle to line clearance',
  center_distance: 'Center to center',
  point_distance: 'Point to point',
  horizontal: 'Horizontal distance',
  vertical: 'Vertical distance',
  line_clearance: 'Line to line clearance',
  diameter: 'Diameter',
  radius: 'Radius',
  angle: 'Angle between lines',
  bounding_width: 'Bounding width',
  bounding_height: 'Bounding height',
  position_offset: 'Position relative to a datum center',
};
export type MeasurementKind = keyof typeof measurementLabels;
export type BoundarySide = 'left' | 'right' | 'bottom' | 'top';
export interface MeasurementRecipe {
  kind: MeasurementKind;
  entity_ids: string[];
  boundary_id?: string;
  side?: BoundarySide;
  point_indices?: [number, number];
  datum_offset?: Point;
}
export interface Measurement {
  id: string;
  recipe: MeasurementRecipe;
  drawing_id: string;
  drawing_revision: number;
  entity_ids: string[];
  algorithm: string;
  units: string;
  value: number;
  path: Point[];
  containment: 'contained' | 'touching' | 'violated' | null;
}
export const featureLabels = {
  plate_boundary: 'Closed boundary',
  hole_candidate: 'Hole candidate',
  confirmed_hole: 'Confirmed hole',
  circle_geometry: 'Circle',
  construction_circle: 'Construction circle',
  reference: 'Reference geometry',
  unknown: 'Unknown geometry',
};
export interface SketchFeature {
  id: string;
  kind: keyof typeof featureLabels;
  entity_ids: string[];
  boundary_ids: string[];
  center: Point | null;
  diameter: number | null;
  layer: string;
  note: string | null;
  axis_aligned: boolean;
}
export interface GeometryInspection {
  features: SketchFeature[];
  warnings: string[];
}

export function cadError(error: HttpErrorResponse, fallback: string): string {
  const detail = error.error?.detail;
  if (typeof detail === 'string') return detail;
  if (typeof detail?.message === 'string') return detail.message;
  if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') return detail[0].msg;
  return fallback;
}
