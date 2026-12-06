import { Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { newId } from '../core/id';
import { Entity, Sketch } from './model';
import {
  ConstraintAction,
  ConstraintKind,
  ConstraintReference,
  ConstraintResult,
  SketchConstraint,
  constraintLabels,
  constraintStatusLabels,
} from './constraint-types';

const dimensional = [
  'distance',
  'horizontal_distance',
  'vertical_distance',
  'radius',
  'diameter',
  'angle',
];
const radial = (e: Entity) => e.type === 'circle' || e.type === 'arc';
const pointKinds: ConstraintKind[] = [
  'coincident',
  'horizontal',
  'vertical',
  'distance',
  'horizontal_distance',
  'vertical_distance',
  'symmetric',
];

@Component({
  selector: 'sketch-constraint-panel',
  imports: [FormsModule],
  templateUrl: './constraint-panel.html',
  styleUrl: './geometry-panel.scss',
})
export class ConstraintPanel {
  constraints = input.required<SketchConstraint[]>();
  sketch = input.required<Sketch>();
  ids = input.required<readonly string[]>();
  version = input.required<number>();
  selection = computed(() => {
    this.version();
    return this.ids().flatMap((id) => this.sketch().entities.find((e) => e.id === id) ?? []);
  });
  units = input<string | null>(null);
  editable = input(true);
  busy = input(false);
  result = input<ConstraintResult | null>(null);
  solve = output<ConstraintAction>();
  constraintGeometrySelected = output<string[]>();
  labels = constraintLabels;
  statusLabels = constraintStatusLabels;
  chosen: ConstraintKind = 'fixed';
  available = computed<ConstraintKind[]>(() => {
    const s = this.selection();
    if (s.length === 1) {
      const [a] = s;
      if (radial(a)) return ['fixed', 'radius', 'diameter'];
      return a.points.length >= 2
        ? ['fixed', ...pointKinds.filter((k) => k !== 'symmetric')]
        : ['fixed'];
    }
    if (s.length === 2) {
      const options = pointKinds.filter((k) => k !== 'symmetric') as ConstraintKind[];
      if (s.every((e) => e.type === 'line'))
        options.push('parallel', 'perpendicular', 'equal_length', 'collinear', 'angle');
      if (s.every(radial)) options.push('concentric', 'equal_radius');
      if (
        s.every((e) => e.type === 'line' || e.type === 'circle') &&
        s.some((e) => e.type === 'circle')
      )
        options.push('tangent');
      return options;
    }
    return s.length === 3 && s[2].type === 'line' ? ['symmetric'] : [];
  });
  rectangle = computed(() => {
    const [item] = this.selection();
    if (
      this.selection().length !== 1 ||
      item.type !== 'polyline' ||
      !item.closed ||
      item.points.length !== 4
    )
      return null;
    if (
      this.constraints().some(
        (c) => c.id.includes(':rectangle-') && c.refs[0].entity_id === item.id,
      )
    )
      return null;
    const [a, b, c, d] = item.points;
    return (a[0] === b[0] && c[0] === d[0] && b[1] === c[1] && d[1] === a[1]) ||
      (a[1] === b[1] && c[1] === d[1] && b[0] === c[0] && d[0] === a[0])
      ? item
      : null;
  });
  get kind() {
    return this.available().includes(this.chosen) ? this.chosen : this.available()[0];
  }
  get dimensional() {
    return dimensional.includes(this.kind);
  }
  get pointReferences() {
    return pointKinds.includes(this.kind);
  }
  vertexA = 0;
  vertexB: number | null = null;
  fixedVertex: number | null = null;
  value: number | null = null;

  sourceIds(item: SketchConstraint) {
    return [...new Set(item.refs.map((ref) => ref.entity_id))];
  }

  add() {
    if (!this.kind || !this.editable() || (this.dimensional && this.value === null)) return;
    const [first, second = first, third] = this.selection();
    let refs: ConstraintReference[] = this.selection().map((e) => ({ entity_id: e.id }));
    if (this.pointReferences)
      refs = [
        { entity_id: first.id, vertex: Math.min(this.vertexA, first.points.length - 1) },
        {
          entity_id: second.id,
          vertex: Math.min(this.vertexB ?? (first === second ? 1 : 0), second.points.length - 1),
        },
        ...(third ? [{ entity_id: third.id }] : []),
      ];
    if (this.kind === 'fixed' && this.fixedVertex !== null)
      refs = [{ entity_id: first.id, vertex: Math.min(this.fixedVertex, first.points.length - 1) }];
    this.solve.emit({
      constraints: [
        ...this.constraints(),
        { id: newId(), kind: this.kind, refs, value: this.dimensional ? this.value : null },
      ],
    });
  }

  drive(id: string, field: HTMLInputElement) {
    const value = field.valueAsNumber;
    // Keep the stored value visible until a successful solve updates the value binding.
    field.value = String(this.constraints().find((c) => c.id === id)?.value ?? '');
    if (!Number.isFinite(value)) return;
    this.solve.emit({
      constraints: this.constraints().map((c) => (c.id === id ? { ...c, value } : c)),
    });
  }

  remove(id: string) {
    this.solve.emit({ constraints: this.constraints().filter((c) => c.id !== id) });
  }
}
