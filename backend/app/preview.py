"""Single-server preview (API + built interface) with fake data only. Not a production setup.

Serves the built frontend from KOPA_STATIC_DIR, or ./dist (Docker layout), or ../frontend/dist (local).
"""
import os
from pathlib import Path

from fastapi.staticfiles import StaticFiles

from app.demo import app

backend_dir = Path(__file__).resolve().parents[1]
candidates = [os.environ.get("KOPA_STATIC_DIR"), backend_dir / "dist", backend_dir.parent / "frontend" / "dist"]
static_dir = next((Path(c) for c in candidates if c and Path(c).is_dir()), None)
if static_dir is None:
    raise RuntimeError("Build the interface first: cd frontend && npm run build")
app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")


@app.get("/{path:path}", include_in_schema=False)
def single_page_app(path: str):
    """Serve files from the built interface, and index.html for app pages like /display/<token>."""
    from fastapi.responses import FileResponse
    candidate = (static_dir / path).resolve()
    if path and candidate.is_file() and static_dir.resolve() in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(static_dir / "index.html")
