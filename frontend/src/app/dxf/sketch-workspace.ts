import { Sketch } from './model';
import { geometryError } from './geometry-validation';
import { removeOrphanAnnotations, syncAnnotations } from './annotations';
import { transformTools } from './transform';

export const sketchTools = [
  'select',
  'pan',
  'line',
  'polyline',
  'rectangle',
  'centerRectangle',
  'circle',
  'threePointCircle',
  'polygon',
  'arc',
  'continueArc',
  ...transformTools,
  'trim',
  'extend',
  'split',
  'offset',
  'fillet',
  'chamfer',
  'measure',
  'dimension',
  'diameter',
  'radius',
  'angular',
] as const;
export type SketchTool = (typeof sketchTools)[number];
export function isSketchTool(value: string): value is SketchTool {
  return (sketchTools as readonly string[]).includes(value);
}
export const isViewTool = (tool: SketchTool) => ['select', 'pan', 'measure'].includes(tool);

/** Validate a clone: failed Finish must not change geometry, annotations or history. */
export function finishIssues(sketch: Sketch): string[] {
  const issues = sketch.entities.flatMap((entity) => {
    const error = geometryError(entity);
    return error ? [`${entity.id}: ${error}`] : [];
  });
  const copy = structuredClone(sketch);
  removeOrphanAnnotations(copy);
  syncAnnotations(copy);
  issues.push(
    ...copy.annotations
      .filter((a) => a.status !== 'valid')
      .map((a) => `${a.id}: ${a.status} dimension reference.`),
  );
  return issues;
}
