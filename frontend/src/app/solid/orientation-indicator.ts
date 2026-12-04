import { Component, computed, input } from '@angular/core';
import { Quaternion, Vector3 } from 'three';

const center = 48;
const axisLength = 27;
const axes = [
  { name: 'X', direction: new Vector3(1, 0, 0) },
  { name: 'Y', direction: new Vector3(0, 1, 0) },
  { name: 'Z', direction: new Vector3(0, 0, 1) },
] as const;

export function projectWorldAxes(rotation: Quaternion) {
  const worldToCamera = rotation.clone().invert();
  const labels: { x: number; y: number }[] = [];

  return axes
    .map(({ name, direction }) => {
      const view = direction.clone().applyQuaternion(worldToCamera);
      const x = view.x;
      const y = -view.y;
      const length = Math.hypot(x, y);
      const endOn = length * axisLength < 4;
      const right = endOn ? Math.SQRT1_2 : x / length;
      const down = endOn ? Math.SQRT1_2 : y / length;
      const tip = { x: center + x * axisLength, y: center + y * axisLength };
      const labelDistance = endOn ? 12 : length * axisLength + 10;
      // At edge views, two axes can project onto the same line. Move their labels
      // perpendicular to the ray while leaving the world-axis geometry in place.
      const candidates = [0, 13, -13, 20, -20].map((offset) => ({
        x: Math.max(8, Math.min(88, center + right * labelDistance - down * offset)),
        y: Math.max(8, Math.min(88, center + down * labelDistance + right * offset)),
      }));
      const label =
        candidates.find(({ x, y }) =>
          labels.every((other) => Math.hypot(x - other.x, y - other.y) >= 13),
        ) ?? candidates[0];
      labels.push(label);

      return { name, tip, label, endOn, depth: view.z };
    })
    .sort((first, second) => first.depth - second.depth);
}

@Component({
  selector: 't360-orientation-indicator',
  template: `
    <svg viewBox="0 0 96 96" role="img" aria-label="World XYZ orientation" focusable="false">
      @for (axis of projected(); track axis.name) {
        @if (!axis.endOn) {
          <line
            class="axis"
            [attr.data-axis]="axis.name"
            x1="48"
            y1="48"
            [attr.x2]="axis.tip.x"
            [attr.y2]="axis.tip.y"
          />
        }
      }
      <circle class="pivot" cx="48" cy="48" r="2" />
      @for (axis of projected(); track axis.name) {
        @if (axis.endOn) {
          <g class="axis" [attr.data-axis]="axis.name">
            <circle class="end-on" cx="48" cy="48" r="4" />
            @if (axis.depth > 0) {
              <circle class="toward" cx="48" cy="48" r="1.25" />
            } @else {
              <path class="away" d="m46.5 46.5 3 3m0-3-3 3" />
            }
          </g>
        }
        <text
          class="axis"
          [attr.data-axis]="axis.name"
          [attr.x]="axis.label.x"
          [attr.y]="axis.label.y"
        >
          {{ axis.name }}
        </text>
      }
    </svg>
  `,
  styleUrl: './orientation-indicator.scss',
})
export class OrientationIndicator {
  readonly rotation = input.required<Quaternion>();
  protected readonly projected = computed(() => projectWorldAxes(this.rotation()));
}
