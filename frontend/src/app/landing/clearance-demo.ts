import { Component, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

interface PlateHole {
  width: number;
  height: number;
  diameter: number;
  centerX: number;
  centerY: number;
}

const defaultGeometry: PlateHole = {
  width: 120,
  height: 80,
  diameter: 40,
  centerX: 60,
  centerY: 40,
};

const geometryStatus = {
  contained: 'Valid. Hole is fully contained.',
  touching: 'Hole touches the plate boundary.',
  intersects: 'Invalid. Hole crosses the plate boundary.',
  outside: 'Invalid. Hole is outside the plate.',
  exteriorContact: 'Invalid. Hole touches the plate from outside.',
  coversPlate: 'Invalid. Hole covers the plate.',
} as const;

export function calculateClearances({ width, height, diameter, centerX, centerY }: PlateHole) {
  if (
    ![width, height, diameter, centerX, centerY].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0 ||
    diameter <= 0
  )
    return null;

  const radius = diameter / 2;
  const left = centerX - radius;
  const right = width - centerX - radius;
  const bottom = centerY - radius;
  const top = height - centerY - radius;
  if (radius === 0 || ![left, right, bottom, top].every(Number.isFinite)) return null;

  const minimum = Math.min(left, right, bottom, top);
  let status: keyof typeof geometryStatus = minimum > 0 ? 'contained' : 'touching';
  if (minimum < 0) {
    // Compare distances to the nearest point and farthest corner of the rectangle.
    const near = Math.hypot(
      Math.max(0, -centerX, centerX - width),
      Math.max(0, -centerY, centerY - height),
    );
    const far = Math.hypot(
      Math.max(Math.abs(centerX), Math.abs(centerX - width)),
      Math.max(Math.abs(centerY), Math.abs(centerY - height)),
    );
    status =
      near > radius
        ? 'outside'
        : near === radius
          ? 'exteriorContact'
          : far <= radius
            ? 'coversPlate'
            : 'intersects';
  }

  return { left, right, bottom, top, minimum, status };
}

@Component({
  selector: 't360-clearance-demo',
  imports: [FormsModule],
  templateUrl: './clearance-demo.html',
  styleUrl: './clearance-demo.scss',
})
export class ClearanceDemo {
  readonly diameter = signal<number | null>(defaultGeometry.diameter);
  readonly centerX = signal<number | null>(defaultGeometry.centerX);
  readonly centerY = signal<number | null>(defaultGeometry.centerY);
  readonly result = computed(() =>
    calculateClearances({
      ...defaultGeometry,
      diameter: this.diameter() ?? Number.NaN,
      centerX: this.centerX() ?? Number.NaN,
      centerY: this.centerY() ?? Number.NaN,
    }),
  );
  readonly status = computed(() => {
    const result = this.result();
    return result
      ? geometryStatus[result.status]
      : 'Enter finite coordinates and a positive hole diameter.';
  });
  readonly circle = computed(() => {
    if (!this.result()) return null;
    const x = this.centerX()!;
    const y = defaultGeometry.height - this.centerY()!;
    const radius = this.diameter()! / 2;
    // Keep extreme coordinates out of the SVG while reporting their calculated values.
    if ([x, y, radius].some((value) => Math.abs(value) > 10_000)) return null;
    return { x, y, radius };
  });

  readonly sides = ['Left', 'Right', 'Bottom', 'Top'] as const;

  clearance(side: (typeof this.sides)[number]) {
    const value = this.result()?.[side.toLowerCase() as 'left' | 'right' | 'bottom' | 'top'];
    return this.format(value);
  }

  format(value: number | undefined) {
    if (value === undefined) return '—';
    const magnitude = Math.abs(value);
    return magnitude >= 100_000 || (magnitude > 0 && magnitude < 0.01)
      ? value.toExponential(2)
      : value.toFixed(2);
  }

  reset() {
    this.diameter.set(defaultGeometry.diameter);
    this.centerX.set(defaultGeometry.centerX);
    this.centerY.set(defaultGeometry.centerY);
  }
}
