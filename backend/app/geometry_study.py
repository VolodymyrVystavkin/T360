"""Coordinate-based Monte Carlo for explicitly selected sketch measurements."""
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field, model_validator

from app.dxf.models import StrictModel
from app.measurements import (
    CLEARANCE_KINDS, RADIAL_KINDS, GeometryError, Measurement, MeasurementGeometry, MeasurementRequest,
)
from app.profiles import EPSILON
from app.variation import Deviation, NormalDeviation


class Variation(StrictModel):
    entity_id: str
    parameter: Literal['center_x', 'center_y', 'diameter']
    distribution: Deviation


class GeometryStudyRequest(MeasurementRequest):
    variations: list[Variation] = Field(min_length=1, max_length=6)
    correlation: list[list[float]] | None = Field(default=None, max_length=6)
    samples: int = Field(default=10000, ge=100, le=200000, strict=True)
    seed: int = Field(default=42, ge=0, le=4294967295, strict=True)
    lower_spec: float | None = Field(default=None, ge=-1e12, le=1e12)
    upper_spec: float | None = Field(default=None, ge=-1e12, le=1e12)
    reject_interference: bool = True

    @model_validator(mode='after')
    def coherent_study(self):
        if self.lower_spec is not None and self.upper_spec is not None and self.lower_spec > self.upper_spec:
            raise ValueError('Lower output specification must be at most the upper specification')
        if len({(v.entity_id, v.parameter) for v in self.variations}) != len(self.variations):
            raise ValueError('Specify one distribution per geometry parameter')
        if self.correlation is None:
            return self
        count = len(self.variations)
        if not all(isinstance(v.distribution, NormalDeviation) for v in self.variations):
            raise ValueError('A correlation matrix requires normal deviations for all parameters')
        if len(self.correlation) != count or any(len(row) != count for row in self.correlation):
            raise ValueError('Provide one correlation row and column per parameter')
        matrix = np.asarray(self.correlation)
        if (not np.all(np.isfinite(matrix)) or np.max(abs(matrix)) > 1 or
                not np.allclose(matrix, matrix.T, atol=1e-12, rtol=0) or
                not np.allclose(matrix.diagonal(), 1, atol=1e-12, rtol=0)):
            raise ValueError('Correlation must be symmetric with a unit diagonal and entries within ±1')
        if np.linalg.eigvalsh(matrix)[0] < -1e-12:
            raise ValueError('Correlation must be positive semidefinite')
        return self


class Quantiles(BaseModel):
    mean: float
    minimum: float
    maximum: float
    p025: float
    median: float
    p975: float


class GeometryStudyResult(BaseModel):
    measurement: Measurement
    variations: list[Variation]
    correlation: list[list[float]] | None
    lower_spec: float | None
    upper_spec: float | None
    reject_interference: bool
    samples: int
    seed: int
    valid: int
    invalid: int
    interfering: int
    out_of_spec: int
    accepted: int
    yield_percent: float | None
    distribution: Quantiles | None
    warnings: list[str]


def _samples(request):
    rng = np.random.default_rng(request.seed)
    if request.correlation is None:
        return (v.distribution.sample(rng, request.samples) for v in request.variations)
    matrix = np.asarray(request.correlation)
    # Clip roundoff at a semidefinite boundary, preserving exact dependence.
    eigenvalues, vectors = np.linalg.eigh((matrix + matrix.T)/2)
    transform = vectors * np.sqrt(np.maximum(eigenvalues, 0))
    correlated = transform @ rng.standard_normal((len(request.variations), request.samples))
    return (v.distribution.mean + v.distribution.standard_deviation * z
            for v, z in zip(request.variations, correlated))


def study_geometry(request: GeometryStudyRequest):
    geometry = MeasurementGeometry(request.sketch, request.recipe)
    kind = request.recipe.kind
    if kind not in RADIAL_KINDS:
        raise GeometryError('unsupported_study', 'Select a measurement that involves a circle or arc.')
    if any(e.construction or e.feature_role == 'reference' for e in geometry.entities):
        raise GeometryError('reference_geometry', 'Study sources must be engineering geometry.')
    if geometry.boundary and len(geometry.boundary.vertices) * request.samples > 10_000_000:
        raise GeometryError('study_work_limit', 'Use fewer samples for this profile edge count.')
    radial = [e for e in geometry.entities if e.type in ('circle', 'arc')]
    indices = {e.id: i for i, e in enumerate(radial) if e.type == 'circle'}
    for v in request.variations:
        if v.entity_id not in indices:
            raise GeometryError('invalid_variation_reference', 'Variations must reference circles in the measurement.')
        if v.parameter == 'diameter' and kind in ('center_distance', 'position_offset'):
            raise GeometryError('unused_variation', 'Center-based measurements use X and Y variation.')
        if v.parameter != 'diameter' and kind in ('diameter', 'radius'):
            raise GeometryError('unused_variation', 'Radius and diameter measurements require diameter variation.')
    centers = [np.broadcast_to(e.points[0], (request.samples, 2)).copy() for e in radial]
    radii = [np.full(request.samples, e.radius) for e in radial]
    for variation, deviations in zip(request.variations, _samples(request)):
        i = indices[variation.entity_id]
        if variation.parameter == 'diameter':
            radii[i] += deviations/2
        else:
            centers[i][:, 0 if variation.parameter == 'center_x' else 1] += deviations
    valid = np.ones(request.samples, dtype=bool)
    for center, radius in zip(centers, radii):
        valid &= (np.abs(center) <= 1e9).all(axis=1) & (radius > 0) & (radius <= 1e9)
    centers, radii = [c[valid] for c in centers], [r[valid] for r in radii]
    values, _, margin = geometry.radial(centers, radii)
    interference = ((margin if margin is not None else values) < -EPSILON
                    if kind in CLEARANCE_KINDS else np.zeros(len(values), dtype=bool))
    inside = np.ones(len(values), dtype=bool)
    if request.lower_spec is not None:
        inside &= values >= request.lower_spec
    if request.upper_spec is not None:
        inside &= values <= request.upper_spec
    accepted = np.count_nonzero(inside & ~interference if request.reject_interference else inside)
    nominal = geometry.measure()
    warnings = ['Deviations use drawing units. The study varies only the specified circle parameters.']
    if ((request.lower_spec is not None and nominal.value < request.lower_spec) or
            (request.upper_spec is not None and nominal.value > request.upper_spec)):
        warnings.append('The nominal measurement lies outside the absolute output specifications.')
    if not len(values):
        warnings.append('No valid geometry was simulated. Yield and percentiles are unavailable.')
    summary = None
    if len(values):
        low, median, high = np.quantile(values, [0.025, 0.5, 0.975])
        summary = Quantiles(mean=values.mean(), minimum=values.min(), maximum=values.max(),
                            p025=low, median=median, p975=high)
    return GeometryStudyResult(
        measurement=nominal, variations=request.variations, correlation=request.correlation,
        lower_spec=request.lower_spec, upper_spec=request.upper_spec, reject_interference=request.reject_interference,
        samples=request.samples, seed=request.seed, valid=len(values), invalid=request.samples-len(values),
        interfering=np.count_nonzero(interference), out_of_spec=np.count_nonzero(~inside), accepted=accepted,
        yield_percent=100*accepted/len(values) if len(values) else None, distribution=summary, warnings=warnings,
    )
