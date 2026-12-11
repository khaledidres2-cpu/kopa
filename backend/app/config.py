"""All settings come from environment variables. No secrets live in code."""
import os
from dataclasses import dataclass


def normalize_database_url(url: str) -> str:
    """Hosting providers hand out postgres:// URLs; SQLAlchemy needs the driver name."""
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


def normalize_origin(origin: str) -> str:
    """Accept 'kopa.netlify.app', 'https://kopa.netlify.app/' etc. and return 'https://kopa.netlify.app'."""
    origin = origin.strip().rstrip("/")
    if "://" not in origin:
        origin = "https://" + origin
    return origin


@dataclass(frozen=True)
class Settings:
    database_url: str
    app_origin: str
    secure_cookies: bool
    session_hours: int = 8
    # Login protection: failures allowed per email / per IP inside the window.
    login_window_minutes: int = 15
    login_max_failures_per_email: int = 5
    login_max_failures_per_ip: int = 20


def load_settings(database_url: str | None = None, secure_cookies: bool | None = None,
                  app_origin: str | None = None) -> Settings:
    url = database_url or os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is required")
    if secure_cookies is None:
        secure_cookies = os.environ.get("KOPA_SECURE_COOKIE", "1") == "1"
    return Settings(
        database_url=normalize_database_url(url),
        app_origin=normalize_origin(app_origin or os.environ.get("APP_ORIGIN", "http://localhost:5173")),
        secure_cookies=secure_cookies,
    )
