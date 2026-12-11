"""The migration files must build exactly the schema the code expects (PostgreSQL only)."""
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import PG_URL


@pytest.mark.skipif(not PG_URL, reason="needs KOPA_TEST_PG_URL")
def test_migrations_match_models():
    engine = create_engine(PG_URL)
    with engine.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    cfg = Config("alembic.ini")
    cfg.attributes["url"] = PG_URL
    command.upgrade(cfg, "head")
    command.check(cfg)          # fails if models and migrations differ
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
