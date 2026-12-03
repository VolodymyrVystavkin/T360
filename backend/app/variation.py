"""Explicit deviation models shared by the tolerance engines."""
from typing import Annotated, Literal

from pydantic import Field, model_validator

from app.dxf.models import StrictModel


class UniformDeviation(StrictModel):
    kind: Literal['uniform'] = 'uniform'
    minimum: float = Field(ge=-1e9, le=1e9)
    maximum: float = Field(ge=-1e9, le=1e9)

    @model_validator(mode='after')
    def ordered(self):
        if self.minimum > self.maximum:
            raise ValueError('Uniform minimum deviation must be at most the maximum')
        return self

    def sample(self, rng, count):
        return rng.uniform(self.minimum, self.maximum, count)


class NormalDeviation(StrictModel):
    kind: Literal['normal']
    mean: float = Field(ge=-1e9, le=1e9)
    standard_deviation: float = Field(gt=0, le=1e9)

    def sample(self, rng, count):
        return rng.normal(self.mean, self.standard_deviation, count)


Deviation = Annotated[UniformDeviation | NormalDeviation, Field(discriminator='kind')]
