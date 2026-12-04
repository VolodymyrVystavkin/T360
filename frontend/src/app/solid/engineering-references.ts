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
} from 'three';
import {
  defaultViewportDisplay,
  isGridSpacing,
  ViewportDisplayOptions,
} from './viewport-display-settings';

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
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface GridLayer {
  spacing: number;
  x: IndexRange | null;
  y: IndexRange | null;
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
    x: visibleIndices(bounds.minX, bounds.maxX, spacing),
    y: visibleIndices(bounds.minY, bounds.maxY, spacing),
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
 * Display-only geometry. Solid meshes are rebased around the model center for precision;
 * known engineering coordinates are converted to the same local origin only for rendering.
 */
export class EngineeringReferences {
  readonly group = new Group();
  readonly axisTips = [new Vector3(), new Vector3(), new Vector3()] as const;
  private readonly minor;
  private readonly major;
  private readonly axes;
  private readonly forward = new Vector3();
  private readonly focus = new Vector3();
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
    const tilt = Math.abs(this.forward.z);
    const eyeHeight = camera.position.z + renderOrigin.z;
    const groundDistance = tilt > 0.025 ? -eyeHeight / this.forward.z : 0;
    const meetsGround = groundDistance > camera.near && groundDistance <= camera.far;
    const span = perspective && meetsGround ? groundDistance * perspectiveScale : spanAtTarget;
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
    this.focus.copy(meetsGround ? camera.position : target);
    if (meetsGround) this.focus.addScaledVector(this.forward, groundDistance);
    this.focus.add(renderOrigin);
    const aspect = perspective
      ? camera.aspect
      : (camera.right - camera.left) / (camera.top - camera.bottom);
    const halfSpan = (span * Math.max(1, aspect)) / Math.max(0.25, tilt);
    const step = Math.min(halfSpan, Math.max(spacing.minor, spacing.major));
    const bounds = {
      minX: Math.floor((this.focus.x - halfSpan) / step) * step,
      maxX: Math.ceil((this.focus.x + halfSpan) / step) * step,
      minY: Math.floor((this.focus.y - halfSpan) / step) * step,
      maxY: Math.ceil((this.focus.y + halfSpan) / step) * step,
    };
    const signature = [
      bounds.minX,
      bounds.maxX,
      bounds.minY,
      bounds.maxY,
      renderOrigin.x,
      renderOrigin.y,
      renderOrigin.z,
      spacing.minor,
      spacing.major,
    ].join('/');
    if (signature === this.lastGrid) return;
    this.lastGrid = signature;

    const majorGrid = gridLayer(bounds, spacing.major);
    this.writeGrid(this.major, bounds, renderOrigin, majorGrid);
    this.writeGrid(this.minor, bounds, renderOrigin, gridLayer(bounds, spacing.minor), majorGrid);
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
    origin: Vector3,
    { x, y, spacing }: GridLayer,
    major?: GridLayer,
  ) {
    let next = 0;
    const startX = bounds.minX - origin.x;
    const endX = bounds.maxX - origin.x;
    const startY = bounds.minY - origin.y;
    const endY = bounds.maxY - origin.y;
    const z = -origin.z;
    if (x && Number.isFinite(startY) && Number.isFinite(endY)) {
      for (let index = x.first; index <= x.last; index++) {
        const coordinate = index * spacing;
        if (major?.x && sharesMajorLine(coordinate, major.spacing)) continue;
        mesh.positions.setXYZ(next++, coordinate - origin.x, startY, z);
        mesh.positions.setXYZ(next++, coordinate - origin.x, endY, z);
      }
    }
    if (y && Number.isFinite(startX) && Number.isFinite(endX)) {
      for (let index = y.first; index <= y.last; index++) {
        const coordinate = index * spacing;
        if (major?.y && sharesMajorLine(coordinate, major.spacing)) continue;
        mesh.positions.setXYZ(next++, startX, coordinate - origin.y, z);
        mesh.positions.setXYZ(next++, endX, coordinate - origin.y, z);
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
