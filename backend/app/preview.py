"""Single-server preview (API + built interface) with fake data only. Not a production setup."""
from app.demo import app
from app.static_site import find_static_dir, serve_interface

static_dir = find_static_dir()
if static_dir is None:
    raise RuntimeError("Build the interface first: cd frontend && npm run build")
serve_interface(app, static_dir)
