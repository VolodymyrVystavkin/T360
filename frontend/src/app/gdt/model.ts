import type { Sketch } from '../dxf/model';

export const characteristics = {
  position: ['Position', '⌖'],
  flatness: ['Flatness', '⏥'],
  straightness: ['Straightness', '⏤'],
  parallelism: ['Parallelism', '∥'],
  perpendicularity: ['Perpendicularity', '⟂'],
  circularity: ['Circularity', '○'],
  line_profile: ['Profile of a line', '⌒'],
  surface_profile: ['Profile of a surface', '⌓'],
} as const;
export type Characteristic = keyof typeof characteristics;
export interface Datum {
  id: string;
  kind: 'datum';
  entity_id: string;
  label: string;
}
export interface DatumFrame {
  id: string;
  kind: 'datum_frame';
  name: string;
  datum_ids: string[];
}
export interface FeatureControl {
  id: string;
  kind: 'feature_control';
  entity_id: string;
  characteristic: Characteristic;
  tolerance: number;
  zone: 'linear' | 'diametrical';
  modifier?: 'MMC' | 'LMC' | null;
  datum_frame_id?: string | null;
}
export type Designation = 'basic' | 'reference';
export interface DimensionDesignation {
  id: string;
  kind: 'dimension_designation';
  annotation_id: string;
  designation: Designation;
}
export type EngineeringAnnotation = Datum | DatumFrame | FeatureControl | DimensionDesignation;
export interface AnnotationReport {
  drawing_id: string;
  revision: number;
  layer: string;
  annotations: EngineeringAnnotation[];
  checks: string[];
  unsupported_checks: string[];
}

/** Geometry deletion and semantic cleanup share the sketch transaction. */
export function pruneEngineeringAnnotations(sketch: Sketch) {
  const records = sketch.gdt;
  if (!records?.length) return;
  const entities = new Set(
    sketch.entities
      .filter((e) => !e.construction && e.feature_role !== 'reference')
      .map((e) => e.id),
  );
  const annotations = new Set(sketch.annotations.map((a) => a.id));
  const datums = new Set(
    records.filter((r) => r.kind === 'datum' && entities.has(r.entity_id)).map((r) => r.id),
  );
  const frames = new Set(
    records
      .filter((r) => r.kind === 'datum_frame' && r.datum_ids.every((id) => datums.has(id)))
      .map((r) => r.id),
  );
  const kept = records.filter((r) => {
    if (r.kind === 'datum') return datums.has(r.id);
    if (r.kind === 'datum_frame') return frames.has(r.id);
    if (r.kind === 'dimension_designation') return annotations.has(r.annotation_id);
    return entities.has(r.entity_id) && (!r.datum_frame_id || frames.has(r.datum_frame_id));
  });
  if (kept.length !== records.length) sketch.gdt = kept;
}
