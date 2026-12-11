import os

from alembic import context
from sqlalchemy import create_engine

from app.config import normalize_database_url
from app.models import Base

url = normalize_database_url(context.config.attributes.get("url") or os.environ["DATABASE_URL"])
engine = create_engine(url)
with engine.connect() as connection:
    if connection.dialect.name == "postgresql":
        # Migrations work on every clinic's rows (row-level security, see migration 0010).
        connection.exec_driver_sql("SELECT set_config('app.bypass', 'on', false)")
        connection.commit()
    context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()
