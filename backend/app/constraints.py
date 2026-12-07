"""Solve connected sketch constraints with bounded nonlinear least squares."""
from collections import defaultdict
from math import atan2, cos, radians, sin
from uuid import NAMESPACE_URL, uuid5
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field
from scipy.optimize import least_squares

from app.dxf.models import ConstraintReference, Entity, Sketch, SketchConstraint, StrictModel
from app.measurements import GeometryError
from app.profiles import EPSILON, axis_rectangle, valid_polygon

SOLVE_TOLERANCE = 1e-7


class SolveRequest(StrictModel):
    sketch: Sketch
    constraints: list[SketchConstraint] = Field(max_length=100)
    rectangle_id: str | None = Field(default=None, max_length=100)


class ConstraintResult(BaseModel):
    status: Literal['fully_constrained', 'underconstrained', 'overconstrained', 'conflicting', 'unsatisfiable']
    degrees_of_freedom: int
    residual: float
    redundant_ids: list[str] = Field(default_factory=list)
    conflicting_ids: list[str] = Field(default_factory=list)
    constraints: list[SketchConstraint]
    changed_entities: list[Entity] = Field(default_factory=list)


def rectangle_constraints(entity: Entity):
    if entity.type != 'polyline' or not entity.closed or axis_rectangle(entity.points) is None:
        raise GeometryError('rectangle_required', 'Select a closed, axis-aligned rectangle.')
    vertices = [ConstraintReference(entity_id=entity.id, vertex=i) for i in range(4)]
    prefix = f'{uuid5(NAMESPACE_URL, entity.id)}:rectangle'
    sides = ['horizontal' if abs(a[1] - b[1]) <= EPSILON else 'vertical'
             for a, b in zip(entity.points, (*entity.points[1:], entity.points[0]))]
    constraints = [
        SketchConstraint(id=f'{prefix}-{i}', kind=kind, refs=[vertices[i], vertices[(i+1) % 4]])
        for i, kind in enumerate(sides)
    ]
    constraints.append(SketchConstraint(id=f'{prefix}-base', kind='fixed', refs=[vertices[0]]))
    for axis, direction, name in [(0, 'horizontal', 'Width'), (1, 'vertical', 'Height')]:
        index = 1 if sides[0] == direction else 3
        delta = entity.points[index][axis] - entity.points[0][axis]
        constraints.append(SketchConstraint(id=f'{prefix}-{name.lower()}', kind=f'{direction}_distance',
                                            refs=[vertices[0], vertices[index]], value=delta, label=name))
    return constraints


def _size(entity):
    return 2*len(entity.points) + {'circle': 1, 'arc': 3}.get(entity.type, 0)


def _groups(constraints):
    index = defaultdict(list)
    for i, constraint in enumerate(constraints):
        for ref in constraint.refs:
            index[ref.entity_id].append(i)
    visited = set()
    for i in range(len(constraints)):
        if i in visited:
            continue
        pending, members, ids = [i], [], {}
        while pending:
            j = pending.pop()
            if j in visited:
                continue
            visited.add(j)
            members.append(j)
            for ref in constraints[j].refs:
                if ref.entity_id not in ids:
                    ids[ref.entity_id] = None
                    pending.extend(index[ref.entity_id])
        yield list(ids), [constraints[j] for j in sorted(members)]


def _length(v):
    return np.linalg.norm(v)


def _cross(a, b):
    return a[0]*b[1] - a[1]*b[0]


class Problem:
    def __init__(self, entities, constraints):
        self.entities = {e.id: e for e in entities}
        self.indices = {}
        self.origin = np.asarray(entities[0].points[0])
        initial, low, high = [], [], []
        for e in entities:
            start = len(initial)
            initial.extend((np.asarray(e.points) - self.origin).ravel())
            low.extend(np.tile(-1e9 - self.origin, len(e.points)))
            high.extend(np.tile(1e9 - self.origin, len(e.points)))
            if e.type in ('circle', 'arc'):
                initial.append(e.radius)
                low.append(0)
                high.append(1e9)
            if e.type == 'arc':
                initial.extend([e.start_angle, e.end_angle])
                low.extend([-360, -360])
                high.extend([360, 360])
            self.indices[e.id] = slice(start, len(initial))
        if len(initial) > 128:
            raise GeometryError('constraint_work_limit', 'This connected constraint group exceeds 128 editable parameters.')
        self.initial = np.asarray(initial)
        self.bounds = (low, high)
        self.constraints = [self.prepare(c) for c in constraints]

    def point(self, state, ref):
        entity = self.entities[ref.entity_id]
        if ref.vertex is None and entity.type not in ('circle', 'arc'):
            raise GeometryError('constraint_vertex_required', 'Choose a vertex for each point reference.')
        i = 2 * (ref.vertex or 0)
        return state[self.indices[entity.id]][i:i+2]

    def line(self, state, ref):
        if self.entities[ref.entity_id].type != 'line' or ref.vertex is not None:
            raise GeometryError('constraint_line_required', 'This constraint needs whole line references.')
        a, b = state[self.indices[ref.entity_id]].reshape(2, 2)
        return a, b-a

    def radius(self, state, ref):
        if ref.vertex is not None or self.entities[ref.entity_id].type not in ('circle', 'arc'):
            raise GeometryError('constraint_radius_required', 'Select a circle or arc as a whole entity.')
        return state[self.indices[ref.entity_id]][2]

    def fixed(self, state, ref):
        if ref.vertex is not None:
            return self.point(state, ref) + self.origin
        e = self.entities[ref.entity_id]
        values = state[self.indices[ref.entity_id]].copy()
        values[:2*len(e.points)] += np.tile(self.origin, len(e.points))
        return values

    def prepare(self, constraint):
        if constraint.kind == 'fixed':
            values = self.fixed(self.initial, constraint.refs[0])
            if len(values) > 24:
                raise GeometryError('fixed_work_limit', 'Fix individual vertices for polylines above 12 vertices.')
            if constraint.anchor is None:
                return constraint.model_copy(update={'anchor': values.tolist()})
            if len(values) != len(constraint.anchor):
                raise GeometryError('fixed_anchor_mismatch', 'Fixed anchor values do not match the reference.')
        elif constraint.kind == 'concentric':
            for ref in constraint.refs:
                self.radius(self.initial, ref)
        return constraint

    def equations(self, state, constraint):
        kind, refs, value = constraint.kind, constraint.refs, constraint.value
        a = refs[0]
        b = refs[1] if len(refs) > 1 else None
        if kind == 'fixed':
            return self.fixed(state, a) - constraint.anchor
        if kind in ('radius', 'diameter'):
            return [self.radius(state, a) - value / (2 if kind == 'diameter' else 1)]
        if kind == 'equal_radius':
            return [self.radius(state, a) - self.radius(state, b)]
        if kind == 'tangent':
            if self.entities[b.entity_id].type == 'line':
                a, b = b, a
            if self.entities[b.entity_id].type != 'circle' or self.entities[a.entity_id].type not in ('circle', 'line'):
                raise GeometryError('unsupported_tangent', 'Tangency currently supports line–circle and circle–circle pairs.')
            if self.entities[a.entity_id].type == 'line':
                start, direction = self.line(state, a)
                distance = abs(_cross(direction, self.point(state, b)-start)) / max(_length(direction), EPSILON)
                return [distance - self.radius(state, b)]
            return [_length(self.point(state, b)-self.point(state, a)) - self.radius(state, a) - self.radius(state, b)]
        if kind in ('parallel', 'perpendicular', 'equal_length', 'collinear', 'angle'):
            start, u = self.line(state, a)
            other, v = self.line(state, b)
            nu, nv = _length(u), _length(v)
            if kind == 'equal_length':
                return [nu-nv]
            unit_u, unit_v = u/max(nu, EPSILON), v/max(nv, EPSILON)
            cross = _cross(unit_u, unit_v)
            scale = max(min(nu, nv), EPSILON)
            if kind == 'parallel':
                return [scale*cross]
            if kind == 'perpendicular':
                return [scale*np.dot(unit_u, unit_v)]
            if kind == 'collinear':
                return [scale*cross, _cross(unit_u, other-start)]
            initial_u, initial_v = self.line(self.initial, a)[1], self.line(self.initial, b)[1]
            angle = atan2(cross, np.dot(unit_u, unit_v))
            delta = angle - radians(value) * (-1 if _cross(initial_u, initial_v) < 0 else 1)
            return [scale*atan2(sin(delta), cos(delta))]
        if kind == 'symmetric':
            start, direction = self.line(state, refs[2])
            unit = direction / max(_length(direction), EPSILON)
            first, second = self.point(state, a), self.point(state, b)
            return [_cross(unit, (first+second)/2-start), np.dot(unit, first-second)]
        delta = self.line(state, a)[1] if b is None else self.point(state, b)-self.point(state, a)
        if kind in ('coincident', 'concentric') or kind == 'distance' and value == 0:
            return delta
        if kind == 'distance':
            return [_length(delta)-value]
        if kind == 'horizontal':
            return [delta[1]]
        if kind == 'vertical':
            return [delta[0]]
        return [delta[0 if kind == 'horizontal_distance' else 1] - value]

    def residuals(self, state):
        return np.concatenate([self.equations(state, c) for c in self.constraints])

    def updates(self, state):
        entities = []
        for entity in self.entities.values():
            values = state[self.indices[entity.id]]
            old = self.initial[self.indices[entity.id]]
            if np.max(np.abs(values-old)) <= EPSILON:
                continue
            points = [tuple(p) for p in values[:2*len(entity.points)].reshape(-1, 2) + self.origin]
            if entity.type in ('line', 'polyline'):
                segments = zip(points, points[1:] + ([points[0]] if entity.closed else []))
                if any(_length(np.subtract(a, b)) <= EPSILON for a, b in segments):
                    raise GeometryError('degenerate_constraint_result', 'Solving would collapse a geometry segment.')
            if entity.type == 'polyline' and entity.closed and not valid_polygon(points):
                raise GeometryError('invalid_constraint_result', 'Solving would create an invalid closed profile.')
            radius = float(values[2]) if entity.type in ('circle', 'arc') else entity.radius
            if radius <= EPSILON:
                raise GeometryError('degenerate_constraint_result', 'Solving would collapse a radius.')
            fields = {'points': points, 'radius': radius, 'revision': entity.revision + 1}
            if entity.type == 'arc':
                fields.update(start_angle=float(values[3]), end_angle=float(values[4]))
            entities.append(entity.model_copy(update=fields))
        return entities

    def solve(self):
        # Preserve already satisfied geometry, including coordinates at explicit bounds.
        residual = self.residuals(self.initial)
        state = self.initial
        if np.max(np.abs(residual)) > SOLVE_TOLERANCE:
            fit = least_squares(self.residuals, state, bounds=self.bounds, jac='3-point',
                                ftol=1e-12, xtol=1e-12, gtol=1e-12, max_nfev=120)
            state, residual = fit.x, fit.fun
            if all(c.kind in ('radius', 'diameter', 'equal_radius') for c in self.constraints):
                # Radial equations leave centers and arc angles free. Preserve their exact input values.
                state = self.initial.copy()
                for indices in self.indices.values():
                    radius = indices.start + 2
                    state[radius] = fit.x[radius]
        error = float(np.max(np.abs(residual)))
        if error > SOLVE_TOLERANCE:
            return error, len(state), [], []
        # Estimate the Jacobian at the accepted solution rather than at a nearby iterate.
        step = 1e-5*np.maximum(1, np.abs(state)*1e-5)
        jacobian = np.column_stack([(self.residuals(state + v) - self.residuals(state - v))/(2*h)
                                    for v, h in zip(np.diag(step), step)])
        rank, cursor, redundant = 0, 0, []
        for c in self.constraints:
            rows = len(self.equations(state, c))
            current = np.linalg.matrix_rank(jacobian[:cursor+rows], tol=1e-7)
            if current - rank < rows:
                redundant.append(c.id)
            rank, cursor = current, cursor + rows
        return error, len(state)-rank, redundant, self.updates(state)


def _conflicts(constraints):
    seen = {}
    conflicts = []
    for c in constraints:
        key = c.kind, tuple((r.entity_id, r.vertex) for r in c.refs)
        old = seen.setdefault(key, c)
        target, previous = c.anchor or ([] if c.value is None else [c.value]), old.anchor or ([] if old.value is None else [old.value])
        if not np.allclose(target, previous, rtol=0, atol=SOLVE_TOLERANCE):
            conflicts.extend([old.id, c.id])
    return list(dict.fromkeys(conflicts))


def solve_constraints(request: SolveRequest):
    entity_map = {e.id: e for e in request.sketch.entities}
    constraints = request.constraints
    if request.rectangle_id:
        if request.rectangle_id not in entity_map:
            raise GeometryError('missing_geometry', 'Selected rectangle is missing.')
        constraints = [*constraints, *rectangle_constraints(entity_map[request.rectangle_id])]
    ids = {record.id for record in [*request.sketch.entities, *request.sketch.annotations, *request.sketch.gdt]}
    if len(constraints) > 100 or len(ids | {c.id for c in constraints}) != len(ids) + len(constraints):
        raise GeometryError('constraint_id', 'Constraint IDs must be unique and within the sketch constraint limit.')
    total = sum(_size(e) for e in entity_map.values())
    degrees, residual, redundant, changes = total, 0, [], []
    processed = {}
    for members, group in _groups(constraints):
        for c in group:
            for ref in c.refs:
                e = entity_map.get(ref.entity_id)
                if e is None or (ref.vertex is not None and ref.vertex >= len(e.points)):
                    raise GeometryError('missing_geometry', 'A constraint references missing geometry or vertex.')
                if e.type == 'line' and _length(np.subtract(*e.points)) <= EPSILON:
                    raise GeometryError('degenerate_geometry', 'Fix zero-length lines before solving constraints.')
        problem = Problem([entity_map[eid] for eid in members], group)
        conflicts = _conflicts(problem.constraints)
        if conflicts:
            return ConstraintResult(status='conflicting', degrees_of_freedom=total, residual=0,
                                    conflicting_ids=conflicts, constraints=request.constraints)
        error, dof, repeated, entities = problem.solve()
        residual = max(residual, error)
        if error > SOLVE_TOLERANCE:
            return ConstraintResult(status='unsatisfiable', degrees_of_freedom=total,
                                    residual=residual, constraints=request.constraints)
        degrees += dof - len(problem.initial)
        redundant.extend(repeated)
        changes.extend(entities)
        processed.update((c.id, c) for c in problem.constraints)
    status = 'overconstrained' if redundant else 'fully_constrained' if not degrees else 'underconstrained'
    return ConstraintResult(status=status, degrees_of_freedom=degrees, residual=residual, redundant_ids=redundant,
                            constraints=[processed[c.id] for c in constraints], changed_entities=changes)
