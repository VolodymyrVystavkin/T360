import Konva from 'konva';
import type { Subscription } from 'rxjs';
import { engineeringSymbols } from '../gdt/render';
import type { SketchViewport, SketchViewportFrame } from '../solid/viewport-controls';
import { cadTheme } from '../ui/canvas-theme';
import { textBounds } from './annotations';
import { dimensionGroup } from './dimension-renderer';
import {
  arcPreview,
  createArc,
  polygonPoints,
  rectanglePoints,
  type ArcGeometry,
  type ArcMethod,
} from './drawing-tools';
import type { Measurement } from './geometry-api';
import { geometryError } from './geometry-validation';
import { ANNOTATION_LAYER, type Entity, type Point, type Sketch } from './model';
import type { SketchTool } from './sketch-workspace';
import type { SnapCandidate } from './snapping';

export interface SketchPointer {
  point: Point;
  entityId?: string;
  annotationId?: string;
  button?: number;
  shiftKey?: boolean;
  background?: boolean;
}

interface CanvasEvents {
  active: () => boolean;
  redraw: () => void;
  click: (pointer: SketchPointer) => void;
  contextMenu: (event: MouseEvent) => void;
  pointerDown: (pointer: SketchPointer) => void;
  pointerMove: (pointer: SketchPointer) => void;
  pointerUp: (pointer: SketchPointer) => void;
  pointerLeave: () => void;
}

interface SketchScene {
  sketch: Sketch;
  tool: SketchTool;
  grid: boolean;
  selected: string;
  selectionIds: readonly string[];
  selectedAnnotation: string;
  measurement: Measurement | null;
  canEdit: boolean;
  start: Point | null;
  moveAnnotation: (id: string, delta: Point) => void;
}

interface DrawingPreview {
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

interface InteractionScene {
  measurement: Measurement | null;
  selectionWindow?: { start: Point; end: Point } | null;
  trimPreview?: readonly Point[];
  draft?: DrawingPreview;
  snap?: SnapCandidate | null;
}

/** Renders the sketch and owns its Konva stage in either a standalone or shared viewport. */
export class SketchCanvas {
  private stage?: Konva.Stage;
  private drawing?: Konva.Layer;
  private interaction?: Konva.Layer;
  private observer?: ResizeObserver;
  private subscription?: Subscription;
  private viewport?: SketchViewport;
  private overlayFrame?: SketchViewportFrame;
  private redraw?: () => void;
  private standaloneZoom = 4;
  private offset: Point = [100, 400];
  private readonly theme = cadTheme();

  get mounted() {
    return !!this.stage;
  }
  get zoom() {
    return this.overlayFrame?.pixelsPerUnit ?? this.standaloneZoom;
  }

  mount(container: HTMLDivElement, viewport: SketchViewport | null, events: CanvasEvents) {
    this.viewport = viewport ?? undefined;
    this.redraw = events.redraw;
    const stage = (this.stage = new Konva.Stage({
      container,
      width: viewport ? Math.max(1, container.clientWidth) : 800,
      height: viewport ? Math.max(1, container.clientHeight) : 600,
    }));
    this.drawing = new Konva.Layer();
    this.interaction = new Konva.Layer({ listening: false });
    stage.add(this.drawing, this.interaction);
    stage.on('click tap', (event) => {
      if (events.active()) events.click(this.pointer(stage, event));
    });
    stage.on('contextmenu', (event) => {
      if (events.active()) events.contextMenu(event.evt);
    });
    stage.on('mousedown', (event) => {
      if (events.active()) events.pointerDown(this.pointer(stage, event));
    });
    stage.on('mousemove', (event) => {
      if (events.active()) events.pointerMove(this.pointer(stage, event));
    });
    stage.on('mouseup', (event) => {
      if (events.active()) events.pointerUp(this.pointer(stage, event));
    });
    stage.on('mouseleave', () => {
      if (events.active()) events.pointerLeave();
    });
    stage.on('wheel', (event) => {
      if (!events.active()) return;
      event.evt.preventDefault();
      const pointer = stage.getPointerPosition();
      if (pointer) this.zoomBy(event.evt.deltaY < 0 ? 1.15 : 1 / 1.15, [pointer.x, pointer.y]);
    });
    if (viewport) this.attachOverlay(stage, viewport, events);
    else this.attachStandalone(stage, container);
  }

  private pointer(
    stage: Konva.Stage,
    event: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
  ): SketchPointer {
    const { x, y } = stage.getPointerPosition() ?? { x: 0, y: 0 };
    return {
      point: [x, y],
      entityId: event.target.attrs['entityId'],
      annotationId: event.target.attrs['annotationId'],
      background: event.target === stage,
      shiftKey: event.evt.shiftKey,
      button: 'button' in event.evt ? event.evt.button : 0,
    };
  }

  private attachOverlay(stage: Konva.Stage, viewport: SketchViewport, events: CanvasEvents) {
    let panOrigin: Point = [0, 0];
    stage.on('dragstart', (event) => {
      if (event.target === stage) panOrigin = [0, 0];
    });
    // Keep the overlay at (0, 0) and pan the shared camera during the drag.
    stage.dragBoundFunc(({ x, y }) => {
      if (events.active()) viewport.panBy([x - panOrigin[0], y - panOrigin[1]]);
      panOrigin = [x, y];
      return { x: 0, y: 0 };
    });
    this.subscription = viewport.sketchFrames.subscribe((frame) => {
      this.overlayFrame = frame;
      if (!events.active()) return;
      for (const layer of stage.getLayers()) {
        const canvas = layer.getCanvas();
        if (canvas.getPixelRatio() !== frame.pixelRatio) canvas.setPixelRatio(frame.pixelRatio);
      }
      if (stage.width() !== frame.width || stage.height() !== frame.height)
        stage.size({ width: frame.width, height: frame.height });
      events.redraw();
      stage.draw();
    });
  }

  private attachStandalone(stage: Konva.Stage, container: HTMLDivElement) {
    stage.on('dragend', (event) => {
      if (event.target !== stage) return;
      this.offset = [this.offset[0] + stage.x(), this.offset[1] + stage.y()];
      stage.position({ x: 0, y: 0 });
      this.redraw?.();
    });
    this.observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = container;
      if (!width || !height) return;
      stage.size({ width, height });
      this.redraw?.();
    });
    this.observer.observe(container);
  }

  setTool(tool: SketchTool) {
    const stage = this.stage;
    if (!stage) return;
    stage.draggable(tool === 'pan');
    if (this.viewport) {
      stage.container().dataset['tool'] = tool;
      stage.container().style.cursor = '';
    }
  }

  screenToPlane([x, y]: Point): Point {
    // The shared viewport enables sketch input only with the camera aligned to XY.
    return this.viewport
      ? this.viewport.screenToPlane([x, y])!
      : [(x - this.offset[0]) / this.zoom, (this.offset[1] - y) / this.zoom];
  }

  planeToScreen([x, y]: Point): Point {
    return (
      this.viewport?.planeToScreen([x, y]) ?? [
        x * this.zoom + this.offset[0],
        this.offset[1] - y * this.zoom,
      ]
    );
  }

  zoomBy(factor: number, anchor?: Point) {
    const stage = this.stage;
    if (!stage) return;
    if (this.viewport) {
      this.viewport.zoomBy(factor, anchor);
      return;
    }
    const [x, y] = anchor ?? [stage.width() / 2, stage.height() / 2];
    const world = this.screenToPlane([x, y]);
    this.standaloneZoom = Math.max(0.02, Math.min(200, this.zoom * factor));
    this.offset = [x - world[0] * this.zoom, y + world[1] * this.zoom];
    this.redraw?.();
  }

  fit(sketch: Sketch) {
    const stage = this.stage;
    if (!stage) return;
    const points = sketch.entities.flatMap((item) =>
      item.type === 'circle' || item.type === 'arc'
        ? [
            [item.points[0][0] - item.radius, item.points[0][1] - item.radius],
            [item.points[0][0] + item.radius, item.points[0][1] + item.radius],
          ]
        : item.points,
    );
    for (const annotation of sketch.annotations) {
      const [minX, minY, maxX, maxY] = textBounds(annotation);
      points.push([minX, minY], [maxX, maxY]);
    }
    if (!points.length) {
      if (this.viewport) this.viewport.fitSketch(undefined, sketch.units);
      else {
        this.standaloneZoom = 4;
        this.offset = [100, 400];
        this.redraw?.();
      }
      return;
    }
    const minimum: Point = [Infinity, Infinity];
    const maximum: Point = [-Infinity, -Infinity];
    for (const [x, y] of points) {
      minimum[0] = Math.min(minimum[0], x);
      minimum[1] = Math.min(minimum[1], y);
      maximum[0] = Math.max(maximum[0], x);
      maximum[1] = Math.max(maximum[1], y);
    }
    if (this.viewport) {
      this.viewport.fitSketch({ minimum, maximum }, sketch.units);
      return;
    }
    this.standaloneZoom = Math.min(
      Math.max(100, stage.width() - 100) / Math.max(maximum[0] - minimum[0], 1),
      Math.max(100, stage.height() - 100) / Math.max(maximum[1] - minimum[1], 1),
    );
    this.offset = [
      (stage.width() - (minimum[0] + maximum[0]) * this.zoom) / 2,
      (stage.height() + (minimum[1] + maximum[1]) * this.zoom) / 2,
    ];
    this.redraw?.();
  }

  destroy() {
    this.subscription?.unsubscribe();
    this.observer?.disconnect();
    this.stage?.destroy();
    this.stage = undefined;
    this.drawing = undefined;
    this.interaction = undefined;
    this.redraw = undefined;
  }

  private drawReferences(stage: Konva.Stage, layer: Konva.Layer, grid: boolean) {
    const width = stage.width(),
      height = stage.height();
    const [originX, originY] = this.planeToScreen([0, 0]);
    let step = 10 * this.zoom;
    while (step < 24) step *= 10;
    while (step > 180) step /= 10;
    if (grid) {
      for (let x = ((originX % step) + step) % step; x < width; x += step)
        layer.add(
          new Konva.Line({
            points: [x, 0, x, height],
            stroke: this.theme.grid,
            strokeWidth: 1,
            listening: false,
          }),
        );
      for (let y = ((originY % step) + step) % step; y < height; y += step)
        layer.add(
          new Konva.Line({
            points: [0, y, width, y],
            stroke: this.theme.grid,
            strokeWidth: 1,
            listening: false,
          }),
        );
    }
    layer.add(
      new Konva.Line({
        points: [0, originY, width, originY],
        stroke: this.theme.axisX,
        listening: false,
      }),
    );
    layer.add(
      new Konva.Line({
        points: [originX, 0, originX, height],
        stroke: this.theme.axisY,
        listening: false,
      }),
    );
  }

  draw(scene: SketchScene) {
    const { stage, drawing } = this;
    if (!stage || !drawing) return;
    drawing.destroyChildren();
    if (!this.viewport || this.viewport.unavailable())
      this.drawReferences(stage, drawing, scene.grid);
    const hidden = new Set(scene.sketch.hidden_layers);
    for (const item of scene.sketch.entities) {
      if (hidden.has(item.layer) && !scene.measurement?.entity_ids.includes(item.id)) continue;
      const highlighted =
        item.id === scene.selected ||
        scene.selectionIds.includes(item.id) ||
        scene.measurement?.entity_ids.includes(item.id);
      const options = {
        dash: item.construction ? [8, 5] : [],
        stroke: highlighted ? this.theme.selected : this.theme.geometry,
        strokeWidth: highlighted ? 2.5 : 1.5,
        hitStrokeWidth: 12,
        entityId: item.id,
      };
      let node: Konva.Shape;
      if (item.type === 'circle') {
        const p = this.planeToScreen(item.points[0]);
        node = new Konva.Circle({ ...options, x: p[0], y: p[1], radius: item.radius * this.zoom });
      } else {
        let points = item.points;
        if (item.type === 'arc') {
          let sweep = (item.end_angle - item.start_angle + 360) % 360;
          if (!sweep) sweep = 360;
          points = Array.from({ length: 97 }, (_, i) => {
            const a = ((item.start_angle + (sweep * i) / 96) * Math.PI) / 180;
            return [
              item.points[0][0] + item.radius * Math.cos(a),
              item.points[0][1] + item.radius * Math.sin(a),
            ] as Point;
          });
        }
        node = new Konva.Line({
          ...options,
          points: points.flatMap((p) => this.planeToScreen(p)),
          closed: item.closed,
        });
      }
      if (scene.tool === 'select') {
        node.on('mouseenter', () => {
          node.stroke(this.theme.selected);
          stage.container().style.cursor = 'pointer';
          drawing.batchDraw();
        });
        node.on('mouseleave', () => {
          node.stroke(options.stroke);
          stage.container().style.cursor = '';
          drawing.batchDraw();
        });
      }
      drawing.add(node);
    }
    if (!hidden.has(ANNOTATION_LAYER)) {
      const designations = new Map(
        scene.sketch.gdt?.flatMap((item) =>
          item.kind === 'dimension_designation'
            ? [[item.annotation_id, item.designation] as const]
            : [],
        ),
      );
      for (const a of scene.sketch.annotations) {
        // Reference order matters for angular dimensions.
        const ordered = a.refs
          .map((id) => scene.sketch.entities.find((e) => e.id === id))
          .filter((e): e is Entity => !!e);
        const group = dimensionGroup(
          a,
          ordered,
          (p) => this.planeToScreen(p),
          this.zoom,
          a.id === scene.selectedAnnotation,
          (delta) => scene.moveAnnotation(a.id, delta),
          this.theme,
          designations.get(a.id),
        );
        group.draggable(scene.tool === 'select' && scene.canEdit);
        drawing.add(group);
      }
      if (scene.sketch.gdt?.length)
        drawing.add(
          engineeringSymbols(
            scene.sketch,
            (p) => this.planeToScreen(p),
            this.theme.dimension,
            this.theme.background,
          ),
        );
    }
    if (scene.start) {
      const p = this.planeToScreen(scene.start);
      drawing.add(
        new Konva.Circle({
          x: p[0],
          y: p[1],
          radius: 4,
          fill: this.theme.selected,
          listening: false,
        }),
      );
    }
    drawing.batchDraw();
  }
  drawInteraction(scene: InteractionScene) {
    const layer = this.interaction;
    if (!layer) return;
    layer.destroyChildren();
    const { measurement, selectionWindow, trimPreview = [], draft, snap } = scene;
    if (measurement?.path.length) {
      const color =
        measurement.containment === 'violated' ? this.theme.warning : this.theme.dimension;
      layer.add(
        new Konva.Line({
          points: measurement.path.flatMap((p) => this.planeToScreen(p)),
          stroke: color,
          strokeWidth: 2,
          dash: [7, 4],
          listening: false,
        }),
      );
      for (const point of measurement.path) {
        const [x, y] = this.planeToScreen(point);
        layer.add(new Konva.Circle({ x, y, radius: 4, fill: color, listening: false }));
      }
    }
    if (selectionWindow) {
      const [x0, y0] = this.planeToScreen(selectionWindow.start);
      const [x1, y1] = this.planeToScreen(selectionWindow.end);
      layer.add(
        new Konva.Rect({
          x: Math.min(x0, x1),
          y: Math.min(y0, y1),
          width: Math.abs(x1 - x0),
          height: Math.abs(y1 - y0),
          fill: this.theme.selected,
          opacity: 0.26,
          stroke: this.theme.selected,
          dash: x1 < x0 ? [6, 4] : [],
          strokeWidth: 2,
          listening: false,
        }),
      );
    }
    if (trimPreview.length === 1) {
      const [x, y] = this.planeToScreen(trimPreview[0]);
      layer.add(
        new Konva.Circle({ x, y, radius: 4, fill: this.theme.dimension, listening: false }),
      );
    } else if (trimPreview.length > 1) {
      layer.add(
        new Konva.Line({
          points: trimPreview.flatMap((p) => this.planeToScreen(p)),
          stroke: this.theme.warning,
          strokeWidth: 3,
          dash: [5, 3],
          listening: false,
        }),
      );
    }
    if (!draft) {
      layer.batchDraw();
      return;
    }
    const previewStyle = {
      stroke: this.theme.selected,
      strokeWidth: 1.5,
      dash: [6, 4],
      listening: false,
    };
    const addCandidates = (items: Entity[]) => {
      for (const item of items) {
        if (geometryError(item)) continue;
        const [x, y] = this.planeToScreen(item.points[0]);
        layer.add(
          item.type === 'circle'
            ? new Konva.Circle({ ...previewStyle, x, y, radius: item.radius * this.zoom })
            : new Konva.Line({
                ...previewStyle,
                points: (item.type === 'arc' ? arcPreview(item) : item.points).flatMap((p) =>
                  this.planeToScreen(p),
                ),
                closed: item.closed,
              }),
        );
      }
    };
    if (draft.tool === 'continueArc') {
      try {
        const arc = draft.continuation();
        layer.add(
          new Konva.Line({
            ...previewStyle,
            points: arcPreview(arc).flatMap((p) => this.planeToScreen(p)),
          }),
        );
      } catch {
        // Collinear pointer positions have no valid tangent arc preview.
      }
    } else if (draft.tool === 'polyline' && draft.points.length) {
      layer.add(
        new Konva.Line({
          ...previewStyle,
          points: [...draft.points, draft.cursor].flatMap((p) => this.planeToScreen(p)),
        }),
      );
      for (const p of draft.points) {
        const [x, y] = this.planeToScreen(p);
        layer.add(
          new Konva.Circle({ x, y, radius: 3, fill: this.theme.selected, listening: false }),
        );
      }
    } else if ((draft.tool === 'arc' || draft.tool === 'threePointCircle') && draft.points.length) {
      layer.add(
        new Konva.Line({
          ...previewStyle,
          points: [...draft.points, draft.cursor].flatMap((p) => this.planeToScreen(p)),
        }),
      );
      if (draft.points.length === 2) {
        try {
          if (draft.tool === 'threePointCircle') {
            const circle = createArc('3-Point', [...draft.points, draft.cursor]);
            const [x, y] = this.planeToScreen(circle.points[0]);
            layer.add(
              new Konva.Circle({ ...previewStyle, x, y, radius: circle.radius * this.zoom }),
            );
          } else {
            const arc = createArc(
              draft.arcMethod,
              draft.scalarArc ? draft.points : [...draft.points, draft.cursor],
              draft.arcScalar,
              draft.arcClockwise,
            );
            layer.add(
              new Konva.Line({
                ...previewStyle,
                dash: [],
                points: arcPreview(arc).flatMap((p) => this.planeToScreen(p)),
              }),
            );
          }
        } catch {
          /* Incomplete/degenerate pointer positions have no arc preview. */
        }
      }
    } else if (draft.modification) {
      try {
        addCandidates(draft.modification());
      } catch {
        // Invalid pointer coordinates or parameters have no modification preview.
      }
    } else if (draft.start) {
      const first = this.planeToScreen(draft.start),
        last = this.planeToScreen(draft.cursor);
      const style = {
        stroke: this.theme.selected,
        strokeWidth: 1.5,
        dash: [6, 4],
        listening: false,
      };
      if (draft.tool === 'circle')
        layer.add(
          new Konva.Circle({
            ...style,
            x: first[0],
            y: first[1],
            radius: Math.hypot(last[0] - first[0], last[1] - first[1]),
          }),
        );
      else {
        const closed = ['rectangle', 'centerRectangle', 'polygon'].includes(draft.tool);
        try {
          const points =
            draft.tool === 'polygon'
              ? polygonPoints(draft.start, draft.cursor, draft.polygonSides)
              : closed
                ? rectanglePoints(draft.start, draft.cursor, draft.tool === 'centerRectangle')
                : [draft.start, draft.cursor];
          layer.add(
            new Konva.Line({
              ...style,
              points: points.flatMap((p) => this.planeToScreen(p)),
              closed,
            }),
          );
        } catch {
          // A degenerate pointer position has no closed profile preview.
        }
      }
    }
    if (snap) {
      const [x, y] = this.planeToScreen(snap.point);
      layer.add(
        new Konva.Rect({
          x: x - 5,
          y: y - 5,
          width: 10,
          height: 10,
          stroke: this.theme.selected,
          strokeWidth: 2,
          listening: false,
        }),
      );
      layer.add(
        new Konva.Text({
          x: x + 9,
          y: y + 9,
          text: snap.kind,
          fill: this.theme.selected,
          fontSize: 12,
          listening: false,
        }),
      );
    }
    layer.batchDraw();
  }
}
