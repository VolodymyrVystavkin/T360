import { Point } from '../dxf/model';

export const operations = {
  extrude: 'Extrude',
  revolve: 'Revolve',
  hole: 'Through hole',
  union: 'Union',
  subtract: 'Subtract',
  intersect: 'Intersect',
  fillet: 'Fillet',
  chamfer: 'Chamfer',
};
export type Operation = keyof typeof operations;
type Base = { id: string };
export type SolidFeature = Base &
  (
    | { kind: 'extrude'; boundary_id: string; depth: number; hole_ids: string[] }
    | { kind: 'revolve'; boundary_id: string; axis: [Point, Point]; angle: number }
    | { kind: 'hole'; base_id: string; circle_id: string }
    | { kind: 'union' | 'subtract' | 'intersect'; base_id: string; tool_id: string }
    | { kind: 'fillet' | 'chamfer'; base_id: string; edge_id: string; size: number }
  );
export type Vector = [number, number, number];
export interface SolidSummary {
  id: string;
  sketch_id?: string;
  kind: Operation | 'step';
  parent_ids: string[];
  entity_ids: string[];
  volumes: number;
  volume: number;
  surface_area: number;
  minimum: Vector;
  maximum: Vector;
}
export interface ModelResult {
  schema_version?: 2;
  document_id?: string;
  document_revision?: number;
  source_sketches?: { drawing_id: string; revision: number }[];
  drawing_id: string | null;
  revision: number | null;
  kernel: string;
  unit: 'mm';
  features: SolidSummary[];
  display_id: string;
  tessellation_tolerance: number;
  faces: { id: string; area: number; points: Vector[]; triangles: Vector[] }[];
  edges: { id: string; length: number; points: Vector[] }[];
}

export function modelDocumentId(model: ModelResult | null): string | null | undefined {
  return model?.schema_version === 2 ? model.document_id : model?.drawing_id;
}

export function isImportedStep(model: ModelResult | null): boolean {
  return model?.schema_version !== 2 && model?.drawing_id === null;
}
export type PickMode = 'solid' | 'face' | 'edge';
export interface Pick {
  kind: PickMode;
  id: string;
}
