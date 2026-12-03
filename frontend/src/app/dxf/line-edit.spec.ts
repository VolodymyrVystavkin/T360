import { extendLine, finishCorner, offsetCurve, splitLine, trimLine } from './line-edit';
import { newEntity } from './model';
import { entitiesInWindow, findSnap } from './snapping';
import { transformed } from './transform';

describe('Line trim and selection geometry', () => {
  it('trims between actual circular or linear cutting edges', () => {
    const target = newEntity('line', [
      [0, 0],
      [20, 0],
    ]);
    const cutter = newEntity('circle', [[10, 0]], 5);
    expect(trimLine(target, [10, 0], [cutter])).toEqual([
      [
        [0, 0],
        [5, 0],
      ],
      [
        [15, 0],
        [20, 0],
      ],
    ]);
    expect(trimLine(target, [18, 0], [cutter])).toEqual([
      [
        [0, 0],
        [15, 0],
      ],
    ]);
    expect(trimLine(target, [10, 0], [newEntity('circle', [[10, 1]], 1)])).toBeNull();
  });
  it('uses window and crossing predicates rather than bounding-box overlap alone', () => {
    const contained = newEntity('line', [
      [1, 1],
      [3, 3],
    ]);
    const crossing = newEntity('line', [
      [-2, 2],
      [6, 2],
    ]);
    const surrounds = newEntity('circle', [[2, 2]], 10);
    expect(entitiesInWindow([contained, crossing, surrounds], [0, 0], [4, 4], false)).toEqual([
      contained.id,
    ]);
    expect(entitiesInWindow([contained, crossing, surrounds], [0, 0], [4, 4], true)).toEqual([
      contained.id,
      crossing.id,
    ]);
  });
  it('snaps to analytic intersections, feet and tangent contacts', () => {
    const line = newEntity('line', [
      [0, 0],
      [17, 0],
    ]);
    const circle = newEntity('circle', [[10, 0]], 3);
    expect(findSnap([13.1, 0.05], [line, circle], 30, 8, ['intersection'])?.point).toEqual([13, 0]);
    expect(findSnap([4.05, 0], [line], 30, 8, ['perpendicular'], 1, [4, 3])?.point).toEqual([4, 0]);
    const tangent = findSnap([11.8, 2.4], [circle], 30, 8, ['tangent'], 1, [15, 0]);
    expect(tangent?.kind).toBe('tangent');
    expect(tangent?.point[0]).toBeCloseTo(11.8);
    expect(tangent?.point[1]).toBeCloseTo(2.4);
  });
  it('extends and splits lines and computes an equal setback and tangent fillet', () => {
    const a = newEntity('line', [
      [0, 0],
      [10, 0],
    ]);
    const b = newEntity('line', [
      [0, 0],
      [0, 10],
    ]);
    const cutter = newEntity('circle', [[20, 0]], 5);
    expect(extendLine(a, [9, 0], [b, cutter])).toEqual([
      [
        [0, 0],
        [15, 0],
      ],
    ]);
    expect(splitLine(a, [4, 1])).toEqual([
      [
        [0, 0],
        [4, 0],
      ],
      [
        [4, 0],
        [10, 0],
      ],
    ]);
    expect(finishCorner(a, b, 'chamfer', 2)[2].points).toEqual([
      [2, 0],
      [0, 2],
    ]);
    const [one, two, arc] = finishCorner(a, b, 'fillet', 2);
    expect(one.points[0][0]).toBeCloseTo(2);
    expect(two.points[0][1]).toBeCloseTo(2);
    expect(arc.radius).toBeCloseTo(2);
    expect(arc.points[0][0]).toBeCloseTo(2);
    expect(arc.points[0][1]).toBeCloseTo(2);
    expect(offsetCurve(a, 2).points).toEqual([
      [0, 2],
      [10, 2],
    ]);
  });
  it('preserves analytic arcs through mirror and scales circle radius', () => {
    const a = { ...newEntity('arc', [[1, 2]], 5), start_angle: 0, end_angle: 90 };
    const [mirrored] = transformed([a], 'mirror', [0, 0], [3, 0], 0, 2);
    expect(mirrored.points).toEqual([[1, -2]]);
    expect([mirrored.start_angle, mirrored.end_angle]).toEqual([270, 0]);
    expect(transformed([a], 'scale', [0, 0], [0, 0], 2, 2)[0].radius).toBe(10);
    expect(transformed([a], 'pattern', [0, 0], [10, 0], 0, 3).map((e) => e.points[0])).toEqual([
      [11, 2],
      [21, 2],
    ]);
  });
});
