import type { Entity } from './model';

export const constraintLabels = {
  coincident: 'Coincident',
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  parallel: 'Parallel',
  perpendicular: 'Perpendicular',
  tangent: 'Tangent',
  concentric: 'Concentric',
  equal_length: 'Equal length',
  equal_radius: 'Equal radius',
  fixed: 'Fixed',
  symmetric: 'Symmetric',
  collinear: 'Collinear',
  distance: 'Distance',
  horizontal_distance: 'Horizontal distance',
  vertical_distance: 'Vertical distance',
  radius: 'Radius',
  diameter: 'Diameter',
  angle: 'Angle',
};
export type ConstraintKind = keyof typeof constraintLabels;
export interface ConstraintReference {
  entity_id: string;
  vertex?: number | null;
}
export interface SketchConstraint {
  id: string;
  kind: ConstraintKind;
  refs: ConstraintReference[];
  value?: number | null;
  anchor?: number[] | null;
  label?: string | null;
}
export const constraintStatusLabels = {
  fully_constrained: 'Fully constrained',
  underconstrained: 'Underconstrained',
  overconstrained: 'Overconstrained',
  conflicting: 'Conflicting constraints',
  unsatisfiable: 'No solution within tolerance',
};
export interface ConstraintResult {
  status: keyof typeof constraintStatusLabels;
  degrees_of_freedom: number;
  residual: number;
  redundant_ids: string[];
  conflicting_ids: string[];
  constraints: SketchConstraint[];
  changed_entities: Entity[];
}
export interface ConstraintAction {
  constraints: SketchConstraint[];
  rectangle_id?: string;
  check?: boolean;
}
