import { LineSegments, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { EngineeringReferences } from './engineering-references';
import { defaultViewportDisplay } from './viewport-display-settings';

function references() {
  return new EngineeringReferences({
    gridMinor: '#263744',
    gridMajor: '#425465',
    worldX: '#ff8888',
    worldY: '#88ff88',
    worldZ: '#8888ff',
  });
}

function layer(guides: EngineeringReferences, name: string) {
  return guides.group.getObjectByName(name) as LineSegments;
}

function guidePoints(segments: LineSegments, renderOrigin: Vector3) {
  const geometry = segments.geometry;
  const attribute = geometry.getAttribute('position');
  return Array.from({ length: geometry.drawRange.count }, (_, index) => {
    return new Vector3().fromBufferAttribute(attribute, index).add(renderOrigin);
  });
}

function topCamera() {
  const camera = new OrthographicCamera(-70, 70, 55, -55, 0.1, 1000);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);
  return camera;
}

describe('Engineering references', () => {
  it('anchors both grid spacings and positive world axes independently of the rebased model', () => {
    const guides = references();
    const origin = new Vector3(112.5, -53.25, 28);
    const camera = topCamera();
    guides.update(camera, new Vector3(), origin, 500, defaultViewportDisplay);

    expect(guides.spacing).toEqual({ minor: 10, major: 50 });
    for (const [name, spacing] of [
      ['Minor grid', 10],
      ['Major grid', 50],
    ] as const) {
      const points = guidePoints(layer(guides, name), origin);
      expect(points.length).toBeGreaterThan(0);
      expect(points.every((point) => point.z === 0)).toBe(true);
      for (let index = 0; index < points.length; index += 2) {
        const position =
          points[index].x === points[index + 1].x ? points[index].x : points[index].y;
        expect(position / spacing).toBeCloseTo(Math.round(position / spacing));
        if (name === 'Minor grid') expect(position % 50).not.toBe(0);
      }
    }
    for (const [index, name] of ['X axis', 'Y axis', 'Z axis'].entries()) {
      const [start, end] = guidePoints(layer(guides, name), origin);
      expect(start.toArray()).toEqual([0, 0, 0]);
      expect(end.getComponent(index)).toBeGreaterThan(0);
      expect(end.toArray().filter((value) => value === 0)).toHaveLength(2);
      expect(end.distanceTo(guides.axisTips[index].clone().add(origin))).toBeLessThan(1e-5);
    }
    guides.dispose();
  });

  it('keeps spacing anchored while panning and adapts it to zoom in both projections', () => {
    const guides = references();
    const target = new Vector3(44.25, 32.5, 0);
    const origin = new Vector3();
    const camera = topCamera();
    camera.position.add(target);
    camera.lookAt(target);
    guides.update(camera, target, origin, 750, defaultViewportDisplay);
    expect(guides.spacing).toEqual({ minor: 10, major: 50 });

    for (const name of ['Minor grid', 'Major grid']) {
      const points = guidePoints(layer(guides, name), origin);
      expect(points.some((point) => point.x === 20 || point.x === 50)).toBe(true);
    }
    camera.zoom = 8;
    guides.update(camera, target, origin, 750, defaultViewportDisplay);
    expect(guides.spacing.minor).toBeLessThan(10);
    expect(guides.spacing.major).toBe(5 * guides.spacing.minor);

    const perspective = new PerspectiveCamera(40, 1, 0.1, 5000);
    perspective.position.set(0, 0, 1800);
    perspective.lookAt(origin);
    guides.update(perspective, origin, origin, 500, defaultViewportDisplay);
    expect(guides.spacing.minor).toBeGreaterThan(10);
    expect(guides.spacing.major).toBe(5 * guides.spacing.minor);
    guides.dispose();
  });

  it('respects fixed spacing and independent visibility, including coincident settings', () => {
    const guides = references();
    const camera = topCamera();
    const origin = new Vector3();
    const settings = {
      ...defaultViewportDisplay,
      adaptiveSpacing: false,
      minorSpacing: 3,
      majorSpacing: 3,
      showAxes: false,
    };
    guides.update(camera, origin, origin, 500, settings);
    expect(guides.spacing).toEqual({ minor: 3, major: 3 });
    expect(layer(guides, 'Major grid').geometry.drawRange.count).toBeGreaterThan(0);
    expect(layer(guides, 'Minor grid').geometry.drawRange.count).toBe(0);
    expect(layer(guides, 'X axis').visible).toBe(false);

    guides.update(camera, origin, origin, 500, { ...settings, showGrid: false, showAxes: true });
    expect(layer(guides, 'Major grid').visible).toBe(false);
    expect(layer(guides, 'Z axis').visible).toBe(true);
    guides.dispose();
  });

  it('does not create unbounded line counts for extreme or malformed spacing', () => {
    const guides = references();
    const camera = topCamera();
    const origin = new Vector3();
    guides.update(camera, origin, origin, 500, {
      ...defaultViewportDisplay,
      adaptiveSpacing: false,
      minorSpacing: Number.MIN_VALUE,
      majorSpacing: Number.MAX_VALUE,
    });
    expect(guides.spacing).toEqual({ minor: Number.MIN_VALUE, major: Number.MAX_VALUE });
    expect(layer(guides, 'Minor grid').geometry.drawRange.count).toBe(0);

    guides.update(camera, origin, origin, 500, {
      ...defaultViewportDisplay,
      minorSpacing: Infinity,
      majorSpacing: -1,
    });
    expect(guides.spacing).toEqual({ minor: 10, major: 50 });
    guides.dispose();
  });

  it('releases every line geometry and material on disposal', () => {
    const guides = references();
    let disposed = 0;
    for (const child of guides.group.children as LineSegments[]) {
      child.geometry.addEventListener('dispose', () => disposed++);
      if (!Array.isArray(child.material))
        child.material.addEventListener('dispose', () => disposed++);
    }
    guides.dispose();
    expect(disposed).toBe(10);
    expect(guides.group.children).toHaveLength(0);
  });
});
