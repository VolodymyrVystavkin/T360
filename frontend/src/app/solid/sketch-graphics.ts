import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Points,
  PointsMaterial,
  Vector3,
  type Material,
  type Matrix4,
  type Object3D,
} from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { DocumentSketch } from '../cad-document/model';
import type { WorkPlane } from '../cad-document/work-plane';
import { type Entity, millimetersPerUnit, type Point, type Sketch } from '../dxf/model';
import { cadTheme } from '../ui/canvas-theme';
import { createPlaneTransform } from './work-plane-three';

export interface SketchDrawing {
  sketch: Sketch;
  selected: string;
  selectionIds: readonly string[];
  highlightedIds?: readonly string[];
  hoverId?: string;
  start: Point | null;
  selectedAnnotation?: string;
  moveAnnotation?: (id: string, delta: Point) => void;
}

interface Stroke {
  color: string;
  width: number;
  dashed?: boolean;
}

interface StrokeBatch {
  style: Stroke;
  coordinates: number[];
}

export function sketchMillimeters(units: string | null) {
  return units && Object.hasOwn(millimetersPerUnit, units) ? millimetersPerUnit[units] : 1;
}

/** Display sampling. The model and picking code continue to use the exact curves. */
export function circularPath(center: Point, radius: number, start = 0, end = 360): Point[] {
  const sweep = ((end - start) % 360 + 360) % 360 || 360;
  const segments = Math.max(3, Math.ceil(128 * sweep / 360));
  return Array.from({ length: segments + 1 }, (_, index) => {
    const angle = (start + sweep * index / segments) * Math.PI / 180;
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
  });
}

export function entityPath(entity: Entity): readonly Point[] {
  if (entity.type === 'circle') return circularPath(entity.points[0], entity.radius);
  if (entity.type === 'arc')
    return circularPath(entity.points[0], entity.radius, entity.start_angle, entity.end_angle);
  return entity.closed ? [...entity.points, entity.points[0]] : entity.points;
}

function group(name: string) {
  const group = new Group();
  group.name = name;
  return group;
}

export function clearGraphics(group: Group) {
  group.traverse((object: Object3D & { geometry?: BufferGeometry; material?: Material }) => {
    object.geometry?.dispose();
    object.material?.dispose();
  });
  group.clear();
}

/** Builds one screen-width stroke mesh per style, with all coordinates local to the scene origin. */
export class SketchStrokes {
  private readonly batches = new Map<string, StrokeBatch>();
  private readonly toScene: Matrix4;
  private readonly vertex = new Vector3();

  constructor(plane: WorkPlane, units: string | null, origin: Vector3) {
    this.toScene = createPlaneTransform(plane, origin, sketchMillimeters(units));
  }

  private xyz([u, v]: Point) {
    return this.vertex.set(u, v, 0).applyMatrix4(this.toScene).toArray();
  }

  path(points: readonly Point[], style: Stroke) {
    if (points.length < 2) return;
    const key = JSON.stringify(style);
    let batch = this.batches.get(key);
    if (!batch) {
      batch = { style, coordinates: [] };
      this.batches.set(key, batch);
    }
    for (let i = 1; i < points.length; i++) {
      batch.coordinates.push(...this.xyz(points[i - 1]), ...this.xyz(points[i]));
    }
  }

  draw(group: Group, order = 12) {
    for (const { style, coordinates } of this.batches.values()) {
      const geometry = new LineSegmentsGeometry().setPositions(coordinates);
      const material = new LineMaterial({
        color: new Color(style.color).getHex(),
        linewidth: style.width,
        dashed: !!style.dashed,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const line = new LineSegments2(geometry, material);
      if (style.dashed) line.computeLineDistances();
      line.renderOrder = order;
      group.add(line);
    }
  }

  points(group: Group, points: readonly Point[], color: string, size: number, order = 16) {
    if (!points.length) return;
    const geometry = new BufferGeometry().setAttribute(
      'position', new Float32BufferAttribute(points.flatMap((point) => this.xyz(point)), 3),
    );
    const material = new PointsMaterial({
      color, size, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false,
    });
    const marks = new Points(geometry, material);
    marks.renderOrder = order;
    group.add(marks);
  }
}

export class NativeSketchGraphics {
  readonly root = group('CAD sketches');
  readonly committed = group('Committed sketches');
  readonly active = group('Active sketch geometry');
  readonly construction = group('Construction geometry');
  readonly selection = group('Sketch selections');
  readonly controls = group('Sketch control points');
  readonly previews = group('Sketch command previews');
  readonly snaps = group('Sketch snap indicators');
  readonly dimensions = group('Sketch dimensions');
  readonly constraints = group('Sketch constraints');
  readonly engineering = group('Engineering annotations');
  readonly theme = cadTheme();
  private committedSketches?: readonly DocumentSketch[];
  private readonly committedGroups = new Map<string, { group: Group; sketch?: Sketch; selected?: boolean }>();
  private selectedId?: string | null;
  private omittedId?: string;
  private readonly committedOrigin = new Vector3(Infinity, Infinity, Infinity);
  private drawing?: SketchDrawing;
  private readonly activeOrigin = new Vector3(Infinity, Infinity, Infinity);

  constructor() {
    this.root.add(
      this.committed, this.active, this.construction, this.selection, this.controls, this.previews,
      this.snaps, this.dimensions, this.constraints, this.engineering,
    );
  }

  showCommitted(sketches: readonly DocumentSketch[], selectedId: string | null, omit: string | undefined, origin: Vector3) {
    const moved = !this.committedOrigin.equals(origin);
    if (sketches === this.committedSketches && selectedId === this.selectedId && omit === this.omittedId && !moved) return;
    this.committedSketches = sketches;
    this.selectedId = selectedId;
    this.omittedId = omit;
    this.committedOrigin.copy(origin);
    const ids = new Set(sketches.map(({ sketch }) => sketch.drawing_id));
    for (const [id, render] of this.committedGroups) {
      if (ids.has(id)) continue;
      clearGraphics(render.group);
      this.committed.remove(render.group);
      this.committedGroups.delete(id);
    }
    for (const { sketch, visible } of sketches) {
      const id = sketch.drawing_id;
      let render = this.committedGroups.get(id);
      if (!render) {
        render = { group: group('Sketch ' + id) };
        render.group.userData['drawingId'] = id;
        this.committedGroups.set(id, render);
        this.committed.add(render.group);
      }
      const selected = id === selectedId;
      render.group.visible = visible && id !== omit;
      if (!moved && render.sketch === sketch && render.selected === selected) continue;
      render.sketch = sketch;
      render.selected = selected;
      clearGraphics(render.group);
      const hidden = new Set(sketch.hidden_layers);
      const strokes = new SketchStrokes(sketch.plane, sketch.units, origin);
      for (const entity of sketch.entities) {
        if (hidden.has(entity.layer)) continue;
        const reference = entity.construction || entity.feature_role === 'reference';
        strokes.path(entityPath(entity), {
          color: selected ? this.theme.selected : reference ? this.theme.worldZ : this.theme.geometry,
          width: selected ? 2 : 1.4,
          dashed: reference,
        });
      }
      strokes.draw(render.group, selected ? 11 : 10);
    }
  }

  showActive(drawing: SketchDrawing | undefined, origin: Vector3) {
    if (drawing === this.drawing && this.activeOrigin.equals(origin)) return;
    this.drawing = drawing;
    this.activeOrigin.copy(origin);
    const groups = [this.active, this.construction, this.selection, this.controls];
    for (const group of groups) clearGraphics(group);
    if (!drawing) return;
    const { sketch } = drawing;
    const hidden = new Set(sketch.hidden_layers);
    const selected = new Set([drawing.selected, ...drawing.selectionIds, ...(drawing.highlightedIds ?? [])]);
    const [active, construction, selection] = [this.active, this.construction, this.selection]
      .map(() => new SketchStrokes(sketch.plane, sketch.units, origin));
    const points: Point[] = drawing.start ? [drawing.start] : [];
    for (const entity of sketch.entities) {
      if (hidden.has(entity.layer) && !drawing.highlightedIds?.includes(entity.id)) continue;
      const marked = selected.has(entity.id);
      const reference = entity.feature_role === 'reference';
      const strokes = marked || entity.id === drawing.hoverId ? selection
        : entity.construction || reference ? construction : active;
      strokes.path(entityPath(entity), {
        color: strokes === selection ? this.theme.selected
          : reference ? this.theme.worldZ : this.theme.geometry,
        width: strokes === selection ? 2.5 : 1.6,
        dashed: entity.construction || reference,
      });
      if (marked) {
        points.push(...entity.points);
        if (entity.type === 'arc') {
          const curve = entityPath(entity);
          points.push(curve[0], curve[curve.length - 1]);
        }
      }
    }
    active.draw(this.active);
    construction.draw(this.construction);
    selection.draw(this.selection, 14);
    active.points(this.controls, points, this.theme.selected, 6);
  }

  updateDashes(millimetersPerPixel: number) {
    this.root.traverse((object) => {
      if (object instanceof LineSegments2 && object.material.dashed) {
        object.material.dashSize = 7 * millimetersPerPixel;
        object.material.gapSize = 4 * millimetersPerPixel;
      }
    });
  }

  dispose() {
    clearGraphics(this.root);
    this.committedGroups.clear();
  }
}
