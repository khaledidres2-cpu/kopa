"""Quick local preview on SQLite with fake data: uvicorn app.demo:app"""
import os

from app.main import create_app
from app.models import Base
from app.seed_demo import seed_demo

if os.environ.get("KOPA_DEMO") != "1":
    raise RuntimeError("Demo mode only")
if not os.environ.get("DATABASE_URL", "").startswith("sqlite"):
    raise RuntimeError("Quick demo uses SQLite. For PostgreSQL run `alembic upgrade head` then `python -m app.seed_demo`.")

app = create_app()
Base.metadata.create_all(app.state.engine)
seed_demo(app.state.engine)
