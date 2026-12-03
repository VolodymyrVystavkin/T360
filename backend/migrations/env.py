from alembic import context
from sqlalchemy import text

from app.accounts.database import engine_for
from app.accounts.models import Base
from app.accounts.settings import database_url


def run():
    url = database_url()
    if url is None:
        raise RuntimeError('Configure PostgreSQL before running migrations.')
    if context.is_offline_mode():
        context.configure(url=url, target_metadata=Base.metadata, literal_binds=True)
        with context.begin_transaction():
            context.run_migrations()
        return
    with engine_for(url).connect() as connection:
        # Serialize startup migrations if several API containers start together.
        connection.execute(text('SELECT pg_advisory_lock(1345556280)'))
        connection.commit()
        try:
            context.configure(connection=connection, target_metadata=Base.metadata)
            with context.begin_transaction():
                context.run_migrations()
        finally:
            connection.rollback()
            connection.execute(text('SELECT pg_advisory_unlock(1345556280)'))
            connection.commit()


run()
