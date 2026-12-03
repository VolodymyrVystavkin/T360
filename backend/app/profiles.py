"""Planar profile topology and distance predicates in drawing coordinates."""
from collections import defaultdict
from dataclasses import dataclass
from itertools import combinations
from math import dist
from uuid import NAMESPACE_URL, uuid5

import numpy as np

from app.dxf.models import Entity, Point, Sketch

EPSILON = 1e-8
MAX_PROFILE_EDGES = 256


def segment_pairs(points, closed):
    return zip(points, (*points[1:], points[0]) if closed else points[1:])


def segment_witness(point, start, end):
    direction = np.subtract(end, start)
    length2 = np.dot(direction, direction)
    if length2 <= EPSILON**2:
        return np.broadcast_to(start, np.shape(point))
    t = np.clip(np.sum((point - start) * direction, axis=-1) / length2, 0, 1)
    return start + t[..., None] * direction


def _side(a, b, p):
    cross = (b[0]-a[0]) * (p[1]-a[1]) - (b[1]-a[1]) * (p[0]-a[0])
    limit = EPSILON * dist(a, b)
    return 0 if abs(cross) <= limit else (1 if cross > 0 else -1)


def _on_segment(a, b, p):
    return all(min(x, y) - EPSILON <= z <= max(x, y) + EPSILON for x, y, z in zip(a, b, p))


def segments_intersect(a, b, c, d):
    ab_c, ab_d, cd_a, cd_b = _side(a, b, c), _side(a, b, d), _side(c, d, a), _side(c, d, b)
    if ab_c * ab_d < 0 and cd_a * cd_b < 0:
        return True
    return any(side == 0 and _on_segment(start, end, p) for side, start, end, p in (
        (ab_c, a, b, c), (ab_d, a, b, d), (cd_a, c, d, a), (cd_b, c, d, b),
    ))


def valid_polygon(points):
    if len(points) < 3 or len(set(points)) != len(points):
        return False
    edges = list(segment_pairs(points, True))
    if any(dist(a, b) <= EPSILON for a, b in edges):
        return False
    # Adjacent edges may continue straight, but may not double back over one another.
    for i, (a, b) in enumerate(edges):
        c = edges[(i+1) % len(edges)][1]
        if _side(a, b, c) == 0 and (_on_segment(a, b, c) or _on_segment(b, c, a)):
            return False
    return not any(segments_intersect(*edges[i], *edges[j])
                   for i, j in combinations(range(len(edges)), 2)
                   if j != i+1 and (i, j) != (0, len(edges)-1))


def axis_rectangle(points):
    if len(points) != 4:
        return None
    xmin, xmax = min(p[0] for p in points), max(p[0] for p in points)
    ymin, ymax = min(p[1] for p in points), max(p[1] for p in points)
    corners = {(xmin, ymin), (xmax, ymin), (xmax, ymax), (xmin, ymax)}
    if xmin + EPSILON >= xmax or ymin + EPSILON >= ymax or any(
        min(dist(p, q) for p in points) > EPSILON for q in corners
    ) or any(abs(a[0] - b[0]) > EPSILON and abs(a[1] - b[1]) > EPSILON
             for a, b in segment_pairs(points, True)):
        return None
    return xmin, ymin, xmax, ymax


@dataclass(frozen=True)
class Boundary:
    id: str
    entity_ids: tuple[str, ...]
    vertices: tuple[Point, ...] = ()
    circle: Entity | None = None

    @property
    def rectangle(self):
        return axis_rectangle(self.vertices)

    def signed_distance(self, centers):
        """Positive inside. Return signed distance and the closest boundary point."""
        centers = np.asarray(centers, dtype=float)
        if self.circle:
            center = np.asarray(self.circle.points[0])
            delta = centers - center
            distance = np.linalg.norm(delta, axis=-1)
            direction = np.divide(delta, distance[..., None], out=np.broadcast_to(
                [1.0, 0.0], delta.shape).copy(), where=distance[..., None] > 0)
            return self.circle.radius - distance, center + self.circle.radius * direction
        best = np.full(centers.shape[:-1], np.inf)
        nearest = np.zeros_like(centers)
        inside = np.zeros(centers.shape[:-1], dtype=bool)
        x, y = centers[..., 0], centers[..., 1]
        for a, b in segment_pairs(self.vertices, True):
            candidate = segment_witness(centers, a, b)
            distance = np.linalg.norm(centers - candidate, axis=-1)
            nearer = distance < best
            best = np.minimum(best, distance)
            nearest = np.where(nearer[..., None], candidate, nearest)
            if a[1] != b[1]:
                crosses = (a[1] > y) != (b[1] > y)
                x_cross = a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
                inside ^= crosses & (x < x_cross)
        return np.where(inside, best, -best), nearest


def _line_rectangles(entities):
    """Find isolated, four-edge rectangles in endpoint-connected, same-layer lines."""
    connections = defaultdict(list)
    remaining = {}
    for entity in entities:
        if entity.type == 'line' and dist(*entity.points) > EPSILON:
            remaining[entity.id] = entity
            for p in entity.points:
                connections[entity.layer, p].append(entity.id)
    while remaining:
        seed = next(iter(remaining.values()))
        pending = [seed.id]
        component = []
        visited_points = set()
        while pending:
            edge = remaining.pop(pending.pop(), None)
            if edge is None:
                continue
            component.append(edge)
            for point in edge.points:
                if point not in visited_points:
                    visited_points.add(point)
                    pending.extend(connections[edge.layer, point])
        if len(component) != 4 or len(visited_points) != 4 or any(
            len(connections[seed.layer, p]) != 2 for p in visited_points
        ):
            continue
        by_id = {e.id: e for e in component}
        vertex = min(visited_points)
        ids, points = [], []
        for _ in range(4):
            eid = min(set(connections[seed.layer, vertex]).difference(ids))
            ids.append(eid)
            points.append(vertex)
            a, b = by_id[eid].points
            vertex = b if a == vertex else a
        # Adjacent perpendicular edges make this a rectangle in any orientation.
        edges = [np.subtract(b, a) for a, b in segment_pairs(points, True)]
        if all(abs(np.dot(a, b)) <= 1e-9 * np.linalg.norm(a) * np.linalg.norm(b)
               for a, b in zip(edges, (*edges[1:], edges[0]))):
            name = str(uuid5(NAMESPACE_URL, repr(sorted(ids))))
            yield Boundary(f'loop:{name}', tuple(ids), tuple(points))


def boundaries(sketch: Sketch):
    result, warnings = {}, []
    eligible = [e for e in sketch.entities if not e.construction and e.feature_role not in ('reference', 'hole')]
    topology_budget = 2_000_000
    for entity in eligible:
        if entity.type == 'circle' and entity.feature_role == 'boundary':
            result[entity.id] = Boundary(entity.id, (entity.id,), circle=entity)
        if entity.type != 'polyline' or not entity.closed:
            continue
        count = len(entity.points)
        if count > MAX_PROFILE_EDGES or count**2 > topology_budget:
            warnings.append(f'Profile {entity.id} exceeds the supported topology work limit.')
            continue
        topology_budget -= count**2
        if not valid_polygon(entity.points):
            warnings.append(f'Profile {entity.id} has a self-intersection or degenerate boundary.')
            continue
        result[entity.id] = Boundary(entity.id, (entity.id,), tuple(entity.points))
    result.update((boundary.id, boundary) for boundary in _line_rectangles(eligible))
    return result, warnings
