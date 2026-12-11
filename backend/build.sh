#!/bin/sh
# Render build: the API's Python packages, then the interface (served by the same service, see app/static_site.py).
set -e
pip install -r requirements.txt
cd ../frontend
npm ci --no-audit --no-fund
npm run build
