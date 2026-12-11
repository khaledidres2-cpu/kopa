import os

from alembic import context
from sqlalchemy import create_engine

from app.config import normalize_database_url
from app.models import Base

url = normalize_database_url(context.config.attributes.get("url") or os.environ["DATABASE_URL"])
engine = create_engine(url)
with engine.connect() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()
