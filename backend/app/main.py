"""Application factory. Run in production with: uvicorn app.main:app"""
from fastapi import FastAPI, Request, Response
from sqlalchemy import create_engine

from app.config import load_settings
from app.routers import (admin, appointments, chart, library, plans, audit_log, auth, clinic, commissions, display, patient_file, patients,
                         prescriptions, rooms, services, users)


def create_app(database_url: str | None = None, secure_cookies: bool | None = None,
               app_origin: str | None = None) -> FastAPI:
    settings = load_settings(database_url, secure_cookies, app_origin)
    is_sqlite = settings.database_url.startswith("sqlite")
    engine = create_engine(settings.database_url, pool_pre_ping=True,
                           connect_args={"check_same_thread": False} if is_sqlite else {})

    app = FastAPI(title="Kopa", version="0.3.0")
    app.state.engine = engine
    app.state.settings = settings

    @app.middleware("http")
    async def reject_cross_site_writes(request: Request, call_next):
        # Extra protection on top of SameSite=strict cookies: writes must come from our own site.
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD", "OPTIONS") and origin not in (None, settings.app_origin):
            return Response(status_code=403)
        return await call_next(request)

    for module in (auth, rooms, patients, patient_file, appointments, audit_log, users, clinic, services, commissions,
                   display, admin, chart, library, plans, prescriptions):
        app.include_router(module.router)
    return app


def __getattr__(name):
    # `uvicorn app.main:app` builds the app lazily from environment variables.
    if name == "app":
        return create_app()
    raise AttributeError(name)
