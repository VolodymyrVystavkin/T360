"""Apply account migrations before serving requests in the backend container."""
import os

from alembic import command
from alembic.config import Config

from .settings import get_settings


if __name__ == '__main__':
    if get_settings().database_url is not None:
        command.upgrade(Config('alembic.ini'), 'head')
    os.execlp('uvicorn', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '8000', '--no-access-log')
