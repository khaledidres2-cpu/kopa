"""Single origin, synthetic-data preview only; not a production deployment."""
import os
from fastapi.staticfiles import StaticFiles
from app.demo import app
from pathlib import Path
if os.getenv('KOPA_DEMO')!='1': raise RuntimeError('Preview only')
app.mount('/', StaticFiles(directory=Path(__file__).resolve().parents[1]/'dist',html=True),name='frontend')
