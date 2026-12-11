"""Serve the built interface from the API service itself (one free Render service, no separate host).

Used when a built interface exists (KOPA_STATIC_DIR, ./dist, or ../frontend/dist). /api/* is never answered
with the interface: unknown API paths stay 404 JSON."""
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

backend_dir = Path(__file__).resolve().parents[1]


def find_static_dir() -> Path | None:
    candidates = [os.environ.get("KOPA_STATIC_DIR"), backend_dir / "dist", backend_dir.parent / "frontend" / "dist"]
    return next((Path(c) for c in candidates if c and (Path(c) / "index.html").is_file()), None)


def serve_interface(app: FastAPI, static_dir: Path) -> None:
    app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")
    root = static_dir.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def single_page_app(path: str):
        """Files from the built interface; index.html for app pages like /display/<token> or /admin."""
        if path == "api" or path.startswith("api/"):
            raise HTTPException(404, "Not found")
        candidate = (static_dir / path).resolve()
        if path and candidate.is_file() and root in candidate.parents:
            # the service worker and its list must never be cached, so updates reach every device
            fresh = candidate.name in ("sw.js", "index.html", "manifest.webmanifest") or candidate.name.startswith("workbox-")
            return FileResponse(candidate, headers={"Cache-Control": "no-cache"} if fresh else None)
        return FileResponse(static_dir / "index.html", headers={"Cache-Control": "no-cache"})
