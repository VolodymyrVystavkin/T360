import type { Vector3 } from 'three';
import type { WorkPlane } from '../cad-document/work-plane';
import { annotationText } from '../dxf/annotations';
import { constraintLabels } from '../dxf/constraint-types';
import { dimensionPaths } from '../dxf/dimension-paths';
import { along, projection, type Segment } from '../dxf/line-edit';
import { ANNOTATION_LAYER, type Point, type Sketch } from '../dxf/model';
import { engineeringMarks } from '../gdt/presentation';
import { clearGraphics, sketchMillimeters, SketchStrokes,
  type NativeSketchGraphics, type SketchDrawing } from './sketch-graphics';

type MarkKind = 'dimension' | 'engineering' | 'constraint';

export interface SketchMark {
  id: string;
  kind: MarkKind;
  position: Point;
  plane: WorkPlane;
  units: string | null;
  cells: string[];
  color: string;
  fontSize: number;
  boxed?: boolean;
  annotationId?: string;
  title?: string;
}

type MarkSketch = Pick<Sketch, 'drawing_id' | 'entities' | 'plane' | 'units' | 'hidden_layers' |
  'annotations' | 'constraints' | 'gdt'>;

function arrow(start: Point, tip: Point, length: number): Point[] {
  const distance = Math.hypot(tip[0] - start[0], tip[1] - start[1]);
  if (!(distance > 0)) return [];
  const dx = (tip[0] - start[0]) * length / distance;
  const dy = (tip[1] - start[1]) * length / distance;
  return [
    [tip[0] - dx - dy * 0.35, tip[1] - dy + dx * 0.35],
    tip,
    [tip[0] - dx + dy * 0.35, tip[1] - dy - dx * 0.35],
  ];
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export class SketchAnnotations {
  private marks: SketchMark[] = [];
  private hits = new Map<string, Point[][]>();
  private committed?: readonly Sketch[];
  private active?: SketchDrawing;
  private showCommitted = true;
  private scale = 0;
  private readonly origin: Vector3;

  constructor(private readonly graphics: NativeSketchGraphics, origin: Vector3) {
    this.origin = origin.clone();
  }

  update(
    committed: readonly Sketch[], active: SketchDrawing | undefined,
    showCommitted: boolean, origin: Vector3, pixelsPerMillimeter: number,
  ): readonly SketchMark[] {
    if (this.committed === committed && this.active === active && this.showCommitted === showCommitted &&
        this.scale === pixelsPerMillimeter && this.origin.equals(origin)) return this.marks;
    this.committed = committed;
    this.active = active;
    this.showCommitted = showCommitted;
    this.scale = pixelsPerMillimeter;
    this.origin.copy(origin);
    this.marks = [];
    this.hits.clear();
    for (const group of [this.graphics.dimensions, this.graphics.engineering, this.graphics.constraints])
      clearGraphics(group);
    if (showCommitted) {
      for (const sketch of committed) {
        if (sketch.drawing_id !== active?.sketch.drawing_id) this.add(sketch);
      }
    }
    if (active) this.add(active.sketch, active);
    return this.marks;
  }

  hit(local: Point, tolerance: number): string | undefined {
    let distance = tolerance;
    let hit: string | undefined;
    for (const [id, paths] of this.hits) {
      for (const points of paths) {
        for (let i = 1; i < points.length; i++) {
          const segment: Segment = [points[i - 1], points[i]];
          const point = along(segment, clamp(projection(segment, local), 0, 1));
          const gap = Math.hypot(local[0] - point[0], local[1] - point[1]);
          if (gap <= distance) {
            distance = gap;
            hit = id;
          }
        }
      }
    }
    return hit;
  }

  private add(sketch: MarkSketch, active?: SketchDrawing) {
    const { theme, dimensions, engineering, constraints } = this.graphics;
    const hidden = new Set(sketch.hidden_layers);
    const entities = new Map(sketch.entities.map((entity) => [entity.id, entity]));
    const zoom = Math.max(1e-9, this.scale * sketchMillimeters(sketch.units));
    const strokes = new SketchStrokes(sketch.plane, sketch.units, this.origin);
    const ids = new Map(sketch.gdt?.flatMap((record) => record.kind === 'dimension_designation'
      ? [[record.annotation_id, record.designation] as const] : []));
    if (!hidden.has(ANNOTATION_LAYER)) {
      for (const annotation of sketch.annotations) {
        const selected = active?.selectedAnnotation === annotation.id;
        const color = annotation.status !== 'valid' || annotation.text_override ? theme.warning
          : selected ? theme.selected
          : annotation.style.color.toLowerCase() === '#f2cc7a' ? theme.dimension : annotation.style.color;
        const style = { color, width: selected ? 2 : 1.25 };
        const entitiesInOrder = annotation.refs.flatMap((id) => entities.get(id) ?? []);
        const paths = entitiesInOrder.length === annotation.refs.length
          ? dimensionPaths(annotation, entitiesInOrder) : [];
        const length = clamp(annotation.style.arrow_size * zoom, 5, 24) / zoom;
        for (const { points, arrows } of paths) {
          strokes.path(points, style);
          if (arrows) strokes.path(arrow(points[points.length - 2], points[points.length - 1], length), style);
          if (arrows === 'both') strokes.path(arrow(points[1], points[0], length), style);
        }
        if (active) this.hits.set(annotation.id, paths.map((path) => path.points));
        const designation = ids.get(annotation.id);
        const text = annotationText(annotation);
        this.marks.push({
          id: sketch.drawing_id + ':dimension:' + annotation.id,
          annotationId: active ? annotation.id : undefined,
          kind: 'dimension', position: annotation.placement.position, plane: sketch.plane, units: sketch.units,
          cells: [designation === 'reference' ? '(' + text + ')' : text],
          boxed: selected || designation === 'basic',
          fontSize: clamp(annotation.style.text_height * zoom, 11, 60), color,
        });
      }
      strokes.draw(dimensions, 16);

      const leaders = new SketchStrokes(sketch.plane, sketch.units, this.origin);
      for (const mark of engineeringMarks(sketch)) {
        const position: Point = [mark.anchor[0] + 19 / zoom, mark.anchor[1] + (16 + 24 * mark.level) / zoom];
        leaders.path([mark.anchor, position], { color: theme.dimension, width: 1.2 });
        this.marks.push({
          id: sketch.drawing_id + ':gdt:' + mark.id, kind: 'engineering', position,
          plane: sketch.plane, units: sketch.units, cells: mark.cells, color: theme.dimension, fontSize: 13, boxed: true,
        });
      }
      leaders.draw(engineering, 16);
    }
    if (!active) return;
    const tags = new Map<string, { point: Point; names: Set<string> }>();
    for (const constraint of sketch.constraints ?? []) {
      const ref = constraint.refs[0];
      const entity = ref && entities.get(ref.entity_id);
      const point = entity?.points[ref.vertex ?? 0];
      if (!entity || !point || hidden.has(entity.layer)) continue;
      const key = entity.id + ':' + (ref.vertex ?? 0);
      const tag = tags.get(key) ?? { point, names: new Set<string>() };
      tag.names.add(constraintLabels[constraint.kind]);
      tags.set(key, tag);
    }
    for (const [key, { point, names }] of tags) {
      const title = [...names].join(' · ');
      this.marks.push({
        id: sketch.drawing_id + ':constraint:' + key, kind: 'constraint',
        position: [point[0] + 9 / zoom, point[1] - 11 / zoom], plane: sketch.plane, units: sketch.units,
        cells: [[...names].slice(0, 2).join(' · ') + (names.size > 2 ? ' …' : '')],
        color: theme.worldZ, fontSize: 11, boxed: true, title,
      });
    }
    strokes.points(constraints, [...tags.values()].map((tag) => tag.point), theme.worldZ, 5);
  }
}
