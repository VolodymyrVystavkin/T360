import { newId } from '../core/id';
import { isWorkPlane, xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';
import type { SketchConstraint } from './constraint-types';
import type { EngineeringAnnotation } from '../gdt/model';
export type Point = [number, number];
export const millimetersPerUnit: Readonly<Record<string, number>> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
};
export type FeatureRole = 'hole' | 'reference' | 'boundary';
export interface PolylineSegment {
  type: 'line';
  start_index: number;
  end_index: number;
}
export function polylineSegments(points: Point[], closed: boolean): PolylineSegment[] {
  return Array.from({ length: Math.max(0, points.length - (closed ? 0 : 1)) }, (_, i) => ({
    type: 'line',
    start_index: i,
    end_index: (i + 1) % points.length,
  }));
}
export interface Entity {
  id: string;
  type: 'line' | 'circle' | 'arc' | 'polyline';
  layer: string;
  points: Point[];
  radius: number;
  start_angle: number;
  end_angle: number;
  closed: boolean;
  source_handle?: string;
  source_type?: string | null;
  revision?: number;
  construction?: boolean;
  feature_role?: FeatureRole | null;
  segments?: PolylineSegment[] | null;
}
export const ANNOTATION_LAYER = 'ASME Y14.5';
export interface AnnotationStyle {
  text_height: number;
  arrow_size: number;
  offset: number;
  color: string;
  show_units: boolean;
}
interface AnnotationBase {
  id: string;
  refs: string[];
  layer: typeof ANNOTATION_LAYER;
  measured_value: number;
  units: string | null;
  precision: number;
  style: AnnotationStyle;
  placement: { position: Point; manual: boolean; collision: boolean };
  mode: 'automatic' | 'manual';
  tolerance: { plus: number; minus: number } | null;
  text_override: string | null;
  revision: number;
  updated_at: string;
  status: 'valid' | 'orphan' | 'invalid';
  source_signature?: string;
}
export type Annotation = AnnotationBase &
  (
    | { type: 'horizontal' | 'vertical' | 'aligned' }
    | { type: 'radius' | 'diameter' }
    | { type: 'angular' }
  );
export interface Sketch {
  drawing_id: string;
  revision: number;
  schema_version: 1;
  plane: WorkPlane;
  edit_state?: 'editing' | 'finished';
  units: string | null;
  entities: Entity[];
  warnings: string[];
  import_report?: {
    version: string;
    original_insunits: number;
    editable_entity_count: number;
    flattened_insert_count: number;
    unsupported: { entity_or_reason: string; count: number }[];
  } | null;
  annotations: Annotation[];
  constraints?: SketchConstraint[];
  gdt?: EngineeringAnnotation[];
  layers: string[];
  hidden_layers: string[];
}
export const defaultStyle = (): AnnotationStyle => ({
  text_height: 3,
  arrow_size: 2,
  offset: 12,
  color: '#f2cc7a',
  show_units: false,
});
export function normalizeSketch(input: Partial<Sketch> & Pick<Sketch, 'entities'>): Sketch {
  if (input.schema_version !== undefined && input.schema_version !== 1)
    throw new Error('Unsupported native sketch schema version.');
  const plane = Object.hasOwn(input, 'plane') ? input.plane : xyWorkPlane;
  if (!isWorkPlane(plane)) throw new Error('Choose a supported sketch plane (XY, XZ or YZ).');
  if (input.edit_state !== undefined && !['editing', 'finished'].includes(input.edit_state))
    throw new Error('Unsupported sketch edit state.');
  return {
    ...input,
    entities: input.entities.map((e) => ({
      ...e,
      revision: e.revision ?? 1,
      construction: e.construction ?? false,
      ...(e.type === 'polyline' ? { segments: polylineSegments(e.points, e.closed) } : {}),
    })),
    drawing_id: input.drawing_id || newId(),
    revision: input.revision || 1,
    schema_version: 1,
    plane,
    edit_state: input.edit_state ?? 'editing',
    units: input.units || null,
    warnings: input.warnings || [],
    annotations: input.annotations || [],
    constraints: input.constraints ?? [],
    gdt: input.gdt ?? [],
    hidden_layers: input.hidden_layers || [],
    layers: [
      ...new Set([
        'Geometry',
        ANNOTATION_LAYER,
        ...(input.layers || []),
        ...input.entities.map((e) => e.layer),
      ]),
    ],
  };
}
export function emptySketch(plane: WorkPlane = xyWorkPlane, units: Sketch['units'] = 'mm'): Sketch {
  return normalizeSketch({ plane, units, entities: [] });
}
export const newEntity = (type: Entity['type'], points: Point[], radius = 1): Entity => ({
  id: newId(),
  type,
  points,
  radius,
  layer: 'Geometry',
  start_angle: 0,
  end_angle: 90,
  closed: false,
  revision: 1,
  construction: false,
});
