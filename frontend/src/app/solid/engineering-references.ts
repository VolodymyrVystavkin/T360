import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  LineBasicMaterial,
  LineSegments,
  OrthographicCamera,
  PerspectiveCamera,
  Vector3,
  type Matrix4,
} from 'three';
import { worldToLocal, xyWorkPlane, type WorkPlane } from '../cad-document/work-plane';
import {
  defaultViewportDisplay,
  isGridSpacing,
  ViewportDisplayOptions,
} from './viewport-display-settings';
import { createPlaneTransform, createScenePlane } from './work-plane-three';

interface ReferenceColors {
  gridMinor: string;
  gridMajor: string;
  worldX: string;
  worldY: string;
  worldZ: string;
}

interface IndexRange {
  first: number;
  last: number;
}

interface GridWindow {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

interface GridLayer {
  spacing: number;
  u: IndexRange | null;
  v: IndexRange | null;
}

const maxLinesPerDirection = 160;
const defaultSpacing = {
  minor: defaultViewportDisplay.minorSpacing,
  major: defaultViewportDisplay.majorSpacing,
};

function makeLines(name: string, color: string, count: number) {
  const positions = new BufferAttribute(new Float32Array(6 * count), 3);
  positions.setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry().setAttribute('position', positions);
  geometry.setDrawRange(0, 0);
  const material = new LineBasicMaterial({ color, depthWrite: false });
  const lines = new LineSegments(geometry, material);
  lines.name = name;
  lines.frustumCulled = false;
  return { lines, positions };
}

function visibleIndices(min: number, max: number, spacing: number): IndexRange | null {
  const first = Math.ceil(min / spacing);
  const last = Math.floor(max / spacing);
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    last < first ||
    last - first >= maxLinesPerDirection
  )
    return null;
  return { first, last };
}

function gridLayer(bounds: GridWindow, spacing: number): GridLayer {
  return {
    spacing,
    u: visibleIndices(bounds.minU, bounds.maxU, spacing),
    v: visibleIndices(bounds.minV, bounds.maxV, spacing),
  };
}

function sharesMajorLine(coordinate: number, spacing: number) {
  const step = coordinate / spacing;
  return (
    Number.isSafeInteger(Math.round(step)) &&
    Math.abs(step - Math.round(step)) <=
      Math.min(1e-7, Number.EPSILON * 8 * Math.max(1, Math.abs(step)))
  );
}

function gridScale(pixelsPerMinor: number) {
  if (!isGridSpacing(pixelsPerMinor) || (pixelsPerMinor >= 28 && pixelsPerMinor <= 84)) return 1;
  const desired = 42 / pixelsPerMinor;
  const decade = 10 ** Math.floor(Math.log10(desired));
  const normalized = desired / decade;
  const step =
    normalized < Math.SQRT2
      ? 1
      : normalized < Math.sqrt(10)
        ? 2
        : normalized < Math.sqrt(50)
          ? 5
          : 10;
  return step * decade;
}

/**
 * Display-only geometry. Grid vertices are placed in the drawing frame and rebased around
 * the model center for rendering. The axes use the engineering world in every view.
 */
export class EngineeringReferences {
  readonly group = new Group();
  readonly axisTips = [new Vector3(), new Vector3(), new Vector3()] as const;
  private readonly minor;
  private readonly major;
  private readonly axes;
  private readonly forward = new Vector3();
  private readonly focus = new Vector3();
  private readonly gridVertex = new Vector3();
  private readonly referenceOrigin = new Vector3();
  private lastGrid = '';
  private axisLength = 0;
  private gridSpacing: Readonly<{ minor: number; major: number }> = defaultSpacing;

  constructor(colors: ReferenceColors) {
    this.minor = makeLines('Minor grid', colors.gridMinor, 2 * maxLinesPerDirection);
    this.major = makeLines('Major grid', colors.gridMajor, 2 * maxLinesPerDirection);
    this.axes = [colors.worldX, colors.worldY, colors.worldZ].map((color, index) => {
      const axis = makeLines(`${'XYZ'[index]} axis`, color, 1);
      axis.lines.renderOrder = 1;
      return axis;
    });
    this.group.name = 'Engineering references';
    this.group.add(this.minor.lines, this.major.lines, ...this.axes.map((axis) => axis.lines));
  }

  get spacing() {
    return this.gridSpacing;
  }

  update(
    camera: PerspectiveCamera | OrthographicCamera,
    target: Vector3,
    renderOrigin: Vector3,
    viewportHeight: number,
    settings: ViewportDisplayOptions,
    gridPlane: WorkPlane = xyWorkPlane,
  ) {
    const perspective = camera instanceof PerspectiveCamera;
    const targetDistance = camera.position.distanceTo(target);
    const orthoSpan = perspective ? 0 : (camera.top - camera.bottom) / camera.zoom;
    const perspectiveScale = perspective
      ? 2 * Math.tan((camera.getEffectiveFOV() * Math.PI) / 360)
      : 0;
    const spanAtTarget = perspective ? targetDistance * perspectiveScale : orthoSpan;
    this.updateAxes(renderOrigin, spanAtTarget, settings.showAxes);

    this.forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const plane = createScenePlane(gridPlane, renderOrigin);
    const facing = plane.normal.dot(this.forward);
    const tilt = Math.abs(facing);
    const eyeHeight = plane.distanceToPoint(camera.position);
    const planeDistance = tilt > 0.025 ? -eyeHeight / facing : 0;
    const meetsPlane = planeDistance > camera.near && planeDistance <= camera.far;
    const span = perspective && meetsPlane ? planeDistance * perspectiveScale : spanAtTarget;
    const edgeOn = tilt < 1e-6 && (!perspective || Math.abs(eyeHeight) < span * 1e-6);
    this.minor.lines.visible = this.major.lines.visible =
      settings.showGrid && !edgeOn && isGridSpacing(span);
    const minor = isGridSpacing(settings.minorSpacing)
      ? settings.minorSpacing
      : defaultSpacing.minor;
    const major = isGridSpacing(settings.majorSpacing)
      ? settings.majorSpacing
      : defaultSpacing.major;
    const scale = settings.adaptiveSpacing ? gridScale(minor * (viewportHeight / span)) : 1;
    const adjustedMinor = minor * scale;
    const adjustedMajor = major * scale;
    const spacing =
      isGridSpacing(adjustedMinor) && isGridSpacing(adjustedMajor)
        ? { minor: adjustedMinor, major: adjustedMajor }
        : { minor, major };
    if (spacing.minor !== this.gridSpacing.minor || spacing.major !== this.gridSpacing.major) {
      this.gridSpacing = spacing;
    }
    if (!this.minor.lines.visible) return;

    // Overscan the view while keeping the displayed subset bounded at shallow angles.
    this.focus.copy(meetsPlane ? camera.position : target);
    if (meetsPlane) this.focus.addScaledVector(this.forward, planeDistance);
    const [u, v] = worldToLocal(gridPlane, this.focus.add(renderOrigin).toArray());
    const aspect = perspective
      ? camera.aspect
      : (camera.right - camera.left) / (camera.top - camera.bottom);
    const halfSpan = (span * Math.max(1, aspect)) / Math.max(0.25, tilt);
    const step = Math.min(halfSpan, Math.max(spacing.minor, spacing.major));
    const bounds = {
      minU: Math.floor((u - halfSpan) / step) * step,
      maxU: Math.ceil((u + halfSpan) / step) * step,
      minV: Math.floor((v - halfSpan) / step) * step,
      maxV: Math.ceil((v + halfSpan) / step) * step,
    };
    const signature = [
      gridPlane,
      bounds.minU,
      bounds.maxU,
      bounds.minV,
      bounds.maxV,
      renderOrigin.x,
      renderOrigin.y,
      renderOrigin.z,
      spacing.minor,
      spacing.major,
    ].join('/');
    if (signature === this.lastGrid) return;
    this.lastGrid = signature;

    const transform = createPlaneTransform(gridPlane, renderOrigin);
    const majorGrid = gridLayer(bounds, spacing.major);
    this.writeGrid(this.major, bounds, transform, majorGrid);
    this.writeGrid(this.minor, bounds, transform, gridLayer(bounds, spacing.minor), majorGrid);
  }

  private updateAxes(renderOrigin: Vector3, span: number, visible: boolean) {
    for (const axis of this.axes) axis.lines.visible = visible && isGridSpacing(span);
    const length = span * 0.3;
    if (length === this.axisLength && renderOrigin.equals(this.referenceOrigin)) return;
    this.axisLength = length;
    this.referenceOrigin.copy(renderOrigin);
    for (const [index, axis] of this.axes.entries()) {
      const tip = this.axisTips[index].copy(renderOrigin).negate();
      axis.positions.setXYZ(0, tip.x, tip.y, tip.z);
      tip.setComponent(index, tip.getComponent(index) + length);
      axis.positions.setXYZ(1, tip.x, tip.y, tip.z);
      axis.positions.needsUpdate = true;
      axis.lines.geometry.setDrawRange(0, 2);
    }
  }

  private writeGrid(
    mesh: ReturnType<typeof makeLines>,
    bounds: GridWindow,
    transform: Matrix4,
    { u, v, spacing }: GridLayer,
    major?: GridLayer,
  ) {
    let next = 0;
    const { minU, maxU, minV, maxV } = bounds;
    const write = (u: number, v: number) => {
      const { x, y, z } = this.gridVertex.set(u, v, 0).applyMatrix4(transform);
      mesh.positions.setXYZ(next++, x, y, z);
    };
    if (u && Number.isFinite(minV) && Number.isFinite(maxV)) {
      for (let index = u.first; index <= u.last; index++) {
        const coordinate = index * spacing;
        if (major?.u && sharesMajorLine(coordinate, major.spacing)) continue;
        write(coordinate, minV);
        write(coordinate, maxV);
      }
    }
    if (v && Number.isFinite(minU) && Number.isFinite(maxU)) {
      for (let index = v.first; index <= v.last; index++) {
        const coordinate = index * spacing;
        if (major?.v && sharesMajorLine(coordinate, major.spacing)) continue;
        write(minU, coordinate);
        write(maxU, coordinate);
      }
    }
    mesh.positions.needsUpdate = true;
    mesh.lines.geometry.setDrawRange(0, next);
  }

  dispose() {
    for (const { lines } of [this.minor, this.major, ...this.axes]) {
      lines.geometry.dispose();
      lines.material.dispose();
    }
    this.group.clear();
  }
}
