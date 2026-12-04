import { TestBed } from '@angular/core/testing';
import { OrientationIndicator, projectWorldAxes } from './orientation-indicator';
import {
  navigationFrames,
  standardViews,
  uprightRotation,
  viewOrientations,
  worldVector,
} from './view-orientations';

describe('World XYZ orientation indicator', () => {
  it('projects the world XY plane correctly from the engineering top view', () => {
    const rotation = uprightRotation(worldVector(standardViews.top.direction, 'z-up'), 'z-up');
    const projected = projectWorldAxes(rotation);
    const x = projected.find(({ name }) => name === 'X')!;
    const y = projected.find(({ name }) => name === 'Y')!;
    const z = projected.find(({ name }) => name === 'Z')!;

    expect(x.tip).toEqual({ x: 75, y: 48 });
    expect(y.tip).toEqual({ x: 48, y: 21 });
    expect(z).toMatchObject({ tip: { x: 48, y: 48 }, endOn: true, depth: 1 });
  });

  it('keeps world labels when the ViewCube switches to the Y-up navigation frame', () => {
    const rotation = uprightRotation(worldVector(standardViews.top.direction, 'y-up'), 'y-up');
    const projected = projectWorldAxes(rotation);
    const y = projected.find(({ name }) => name === 'Y')!;
    const z = projected.find(({ name }) => name === 'Z')!;

    expect(y.endOn).toBe(true);
    expect(y.depth).toBeCloseTo(1);
    expect(z.tip.x).toBeCloseTo(48);
    expect(z.tip.y).toBeCloseTo(75);
  });

  it('leaves room for all labels across every ViewCube orientation', () => {
    for (const { id: frame } of navigationFrames) {
      for (const view of viewOrientations) {
        const projected = projectWorldAxes(
          uprightRotation(worldVector(view.direction, frame), frame),
        );
        for (const [index, { label }] of projected.entries()) {
          expect(label.x, view.label).toBeGreaterThanOrEqual(8);
          expect(label.y, view.label).toBeGreaterThanOrEqual(8);
          expect(label.x, view.label).toBeLessThanOrEqual(88);
          expect(label.y, view.label).toBeLessThanOrEqual(88);
          for (const other of projected.slice(0, index)) {
            expect(
              Math.hypot(label.x - other.label.x, label.y - other.label.y),
              view.label,
            ).toBeGreaterThanOrEqual(13 - 1e-9);
          }
        }
      }
    }
  });

  it('redraws when the camera changes and distinguishes an approaching axis from a receding one', () => {
    const fixture = TestBed.createComponent(OrientationIndicator);
    fixture.componentRef.setInput(
      'rotation',
      uprightRotation(worldVector([0, 0, 1], 'z-up'), 'z-up'),
    );
    fixture.detectChanges();
    const indicator: HTMLElement = fixture.nativeElement;

    expect(indicator.querySelector('svg[aria-label="World XYZ orientation"]')).not.toBeNull();
    expect(indicator.querySelector('[data-axis="Z"] .toward')).not.toBeNull();
    fixture.componentRef.setInput(
      'rotation',
      uprightRotation(worldVector([0, 0, -1], 'z-up'), 'z-up'),
    );
    fixture.detectChanges();
    expect(indicator.querySelector('[data-axis="Z"] .away')).not.toBeNull();
    expect(indicator.querySelectorAll('text')).toHaveLength(3);
  });
});
