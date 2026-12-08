import type { Group, Vector3 } from 'three';
import type { WorkPlane } from '../cad-document/work-plane';
import type { Measurement } from '../dxf/geometry-api';
import {
  createArc,
  polygonPoints,
  rectanglePoints,
  type ArcGeometry,
  type ArcMethod,
} from '../dxf/drawing-tools';
import { geometryError } from '../dxf/geometry-validation';
import type { Entity, Point } from '../dxf/model';
import type { SketchTool } from '../dxf/sketch-workspace';
import type { SnapCandidate } from '../dxf/snapping';
import {
  circularPath,
  clearGraphics,
  entityPath,
  SketchStrokes,
  type NativeSketchGraphics,
} from './sketch-graphics';

export interface DrawingPreview {
  tool: SketchTool;
  cursor: Point;
  start: Point | null;
  points: Point[];
  polygonSides: number;
  arcMethod: ArcMethod;
  scalarArc: boolean;
  arcScalar: number;
  arcClockwise: boolean;
  continuation: () => ArcGeometry;
  modification?: () => Entity[];
}

export interface SketchPreview {
  measurement: Measurement | null;
  selectionWindow?: { start: Point; end: Point } | null;
  trimPreview?: readonly Point[];
  draft?: DrawingPreview;
  snap?: SnapCandidate | null;
}

export class SketchPreviews {
  private previous?: SketchPreview;
  private readonly origin: Vector3;
  private plane?: WorkPlane;
  private units?: string | null;

  constructor(private readonly graphics: NativeSketchGraphics, origin: Vector3) {
    this.origin = origin.clone();
  }

  show(preview: SketchPreview | undefined, plane: WorkPlane, units: string | null, origin: Vector3) {
    if (preview === this.previous && plane === this.plane && units === this.units && this.origin.equals(origin)) return;
    this.previous = preview;
    this.plane = plane;
    this.units = units;
    this.origin.copy(origin);
    const { previews, snaps, theme } = this.graphics;
    clearGraphics(previews);
    clearGraphics(snaps);
    if (!preview) return;
    const strokes = new SketchStrokes(plane, units, origin);
    const highlight = { color: theme.selected, width: 1.6, dashed: true };
    const { measurement, selectionWindow, trimPreview, draft, snap } = preview;
    if (measurement?.path.length) {
      const color = measurement.containment === 'violated' ? theme.warning : theme.dimension;
      strokes.path(measurement.path, { color, width: 2, dashed: true });
      strokes.points(previews, measurement.path, color, 7);
    }
    if (selectionWindow) {
      const { start, end } = selectionWindow;
      const corners = rectanglePoints(start, end, false);
      strokes.path([...corners, corners[0]], { ...highlight, dashed: end[0] < start[0] });
    }
    if (trimPreview?.length === 1) strokes.points(previews, trimPreview, theme.dimension, 8);
    else if (trimPreview?.length)
      strokes.path(trimPreview, { color: theme.warning, width: 3, dashed: true });

    if (draft) this.drawing(draft, strokes, previews, highlight);
    if (snap) strokes.points(snaps, [snap.point], theme.selected, 10, 19);
    strokes.draw(previews, 15);
  }

  private drawing(
    draft: DrawingPreview,
    strokes: SketchStrokes,
    group: Group,
    highlight: { color: string; width: number; dashed: boolean },
  ) {
    if (draft.start) strokes.points(group, [draft.start], highlight.color, 7);
    if (draft.tool === 'polyline' || draft.tool === 'arc' || draft.tool === 'threePointCircle') {
      strokes.path([...draft.points, draft.cursor], highlight);
      strokes.points(group, draft.points, highlight.color, 6);
    }
    try {
      if (draft.tool === 'continueArc') {
        const arc = draft.continuation();
        strokes.path(circularPath(arc.points[0], arc.radius, arc.start_angle, arc.end_angle), highlight);
      } else if (draft.tool === 'arc' && draft.points.length === 2) {
        const arc = createArc(
          draft.arcMethod, draft.scalarArc ? draft.points : [...draft.points, draft.cursor],
          draft.arcScalar, draft.arcClockwise,
        );
        strokes.path(circularPath(arc.points[0], arc.radius, arc.start_angle, arc.end_angle), {
          ...highlight, dashed: false,
        });
      } else if (draft.tool === 'threePointCircle' && draft.points.length === 2) {
        const circle = createArc('3-Point', [...draft.points, draft.cursor]);
        strokes.path(circularPath(circle.points[0], circle.radius), highlight);
      } else if (draft.modification) {
        for (const entity of draft.modification()) {
          if (!geometryError(entity)) strokes.path(entityPath(entity), highlight);
        }
      } else if (draft.start && draft.tool !== 'polyline') {
        const [first, last] = [draft.start, draft.cursor];
        if (draft.tool === 'circle') {
          const radius = Math.hypot(last[0] - first[0], last[1] - first[1]);
          if (radius > 0) strokes.path(circularPath(first, radius), highlight);
        } else {
          const closed = ['rectangle', 'centerRectangle', 'polygon'].includes(draft.tool);
          const points = draft.tool === 'polygon' ? polygonPoints(first, last, draft.polygonSides)
            : closed ? rectanglePoints(first, last, draft.tool === 'centerRectangle') : [first, last];
          strokes.path(closed ? [...points, points[0]] : points, highlight);
        }
      }
    } catch {
      // Incomplete and degenerate commands have no curve preview.
    }
  }
}
