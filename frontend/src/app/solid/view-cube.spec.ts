import { TestBed } from '@angular/core/testing';
import { Vector2, Vector3 } from 'three';
import { ViewCubeComponent } from './view-cube';
import { pickCubeRegion, projectCube } from './view-cube-geometry';
import {
  alignedView,
  cameraInNavigationFrame,
  navigationFrames,
  standardViews,
  uprightRotation,
  viewOrientations,
  worldVector,
} from './view-orientations';

describe('ViewCube geometry', () => {
  it('has six faces, twelve edges and eight corners with distinct directions', () => {
    expect(viewOrientations.filter((view) => view.kind === 'face')).toHaveLength(6);
    expect(viewOrientations.filter((view) => view.kind === 'edge')).toHaveLength(12);
    expect(viewOrientations.filter((view) => view.kind === 'corner')).toHaveLength(8);
    expect(new Set(viewOrientations.map((view) => view.direction.join(','))).size).toBe(26);
  });

  it.each(navigationFrames)('identifies and picks every orientation in $label', ({ id: frame }) => {
    for (const view of viewOrientations) {
      const direction = worldVector(view.direction, frame);
      const orientation = cameraInNavigationFrame(uprightRotation(direction, frame), frame);
      const regions = projectCube(orientation, 132);
      const polygon = regions.find((region) => region.view.id === view.id);
      expect(polygon, view.label).toBeDefined();
      const center = polygon!.outline
        .reduce((sum, vertex) => sum.add(vertex), new Vector2())
        .divideScalar(polygon!.outline.length);
      expect(pickCubeRegion(regions, center)?.id, view.label).toBe(view.id);
      expect(alignedView(orientation)?.id, view.label).toBe(view.id);
      expect(pickCubeRegion(regions, new Vector2(0, 0))).toBeUndefined();
    }
  });

  it.each(navigationFrames)('keeps the screen upright at the poles in $label', ({ id: frame }) => {
    for (const sign of [1, -1]) {
      const direction = worldVector([0, 0, sign], frame);
      const rotation = uprightRotation(direction, frame);
      expect(new Vector3(0, 0, 1).applyQuaternion(rotation).distanceTo(direction)).toBeLessThan(
        1e-12,
      );
      expect(
        new Vector3(0, 1, 0).applyQuaternion(rotation).distanceTo(worldVector([0, sign, 0], frame)),
      ).toBeLessThan(1e-12);
    }
  });
});

describe('ViewCube controls', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exposes every preset and synchronizes the keyboard controls with the camera', () => {
    // The native controls also work without a Canvas 2D context.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const fixture = TestBed.createComponent(ViewCubeComponent);
    const world = 'z-up';
    fixture.componentRef.setInput(
      'rotation',
      uprightRotation(worldVector(standardViews.iso.direction, world), world),
    );
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const orientations = element.querySelector<HTMLSelectElement>(
      'select[aria-label="View orientation"]',
    )!;
    expect(orientations.options.length).toBe(27);
    expect(orientations.value).toBe('top-front-right');
    const emitted: string[] = [];
    fixture.componentInstance.viewSelected.subscribe((view) => emitted.push(view.id));
    fixture.componentInstance.frameChanged.subscribe((frame) => emitted.push(frame));
    fixture.componentInstance.home.subscribe(() => emitted.push('home'));

    orientations.value = 'bottom-back-left';
    orientations.dispatchEvent(new Event('change'));
    fixture.componentRef.setInput(
      'rotation',
      uprightRotation(worldVector([0, 0, -1], world), world),
    );
    fixture.detectChanges();
    expect(orientations.value).toBe('bottom');
    fixture.componentRef.setInput('frame', 'y-up');
    fixture.detectChanges();
    expect(orientations.value).toBe('back');
    const axes = element.querySelectorAll('select')[1];
    axes.value = 'z-up';
    axes.dispatchEvent(new Event('change'));
    element.querySelector('button')!.click();
    expect(emitted).toEqual(['bottom-back-left', 'z-up', 'home']);
  });
});
