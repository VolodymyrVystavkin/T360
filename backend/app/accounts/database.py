"""Lazy PostgreSQL connections for account and project endpoints."""
from functools import lru_cache
from typing import Annotated

from fastapi import Depends, HTTPException
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from .settings import Settings, get_settings

Config = Annotated[Settings, Depends(get_settings)]


@lru_cache
def engine_for(url: URL):
    return create_engine(url, pool_pre_ping=True, hide_parameters=True, connect_args={'connect_timeout': 5})


def get_database(settings: Config):
    if settings.database_url is None:
        raise HTTPException(503, detail={'code': 'accounts_unavailable', 'message': 'Account storage is unavailable.'})
    with Session(engine_for(settings.database_url), expire_on_commit=False) as session:
        yield session


Database = Annotated[Session, Depends(get_database)]
