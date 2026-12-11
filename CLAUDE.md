# Kopa — project record (read this first)

Dental clinic management SaaS (multi-tenant). Kopa (Sudan) is the first clinic. Owner: Khaled (not a developer — explain in simple Arabic, run commands yourself, list manual steps exactly). Reply to him in Arabic only, with no English words at all.

## Approved decisions
- Five-phase plan from the original brief. One phase at a time; tests + how-to-try + owner approval after each; git commit after each successful step.
- Stack: FastAPI + PostgreSQL + SQLAlchemy + Alembic; React + TypeScript + Vite + Tailwind.
- Original Kopa logo, green `#05533d` / gold `#b28b3c`. Arabic (RTL) + English. IBM Plex Sans Arabic bundled locally (@fontsource), no runtime font download.
- Currency SDG with optional USD and editable exchange rate saved per invoice (Phase 3).
- Clinic timezone stored per clinic (default `Africa/Khartoum`). Times sent without a zone are read as clinic time; the API always returns UTC; the UI displays in clinic time.
- Duplicate patients: API returns 409 `possible_duplicate` with matches (Arabic spelling variants, phone formats incl. +249 / Arabic digits); reception may confirm with `confirm_not_duplicate`.
- **Trial period must cost $0** (Khaled, 2026-12-11). Hosting approved — see "Hosting" below.
- No paid services, no real patient data, no integration shown as working unless it is.

## Code layout
- `backend/app/config.py` settings from env · `models.py` tables · `deps.py` auth/role/tenant/audit helpers
- `backend/app/routers/` one file per area: auth, rooms, patients, appointments, audit_log
- `backend/migrations/` Alembic (0001 initial schema). `seed_demo.py` fake data (KOPA_DEMO=1 only). `demo.py`/`preview.py` local SQLite preview.
- `frontend/src/` `api.ts`, `i18n.tsx` (all text, AR/EN), `types.ts`, `App.tsx`, `components/*Panel.tsx`
- Visit state rules live in `routers/appointments.py` (TRANSITIONS) and are mirrored in `AppointmentsPanel.tsx`.

## Tests
`cd backend && python -m pytest -q` (SQLite). Set `KOPA_TEST_PG_URL=postgresql+psycopg://...` to also run every test on PostgreSQL plus the migration check.
Last run 2026-12-11: 33 passed on SQLite + PostgreSQL 16. Frontend `npm run build` passes. Browser check done (login, duplicate warning, booking in clinic time from a Dubai-timezone browser, status change, EN/dark, mobile login).

## Status
Phase 1 in progress (not accepted). Done: login with rate limiting, sessions, tenant isolation (tested), rooms (owner adds), patients (search, duplicate warning), booking with overlap prevention, visit statuses with role rules, audit log with details, PostgreSQL + Alembic.
Not done in Phase 1: super-admin panel + subscriptions, setup wizard, user management screen, assistant/accountant permissions, full patient file (history, allergies, attachments), calendar day/week/month, waiting-room TV screen + queue numbers + live updates, PWA/offline, sidebar dashboard, backups + tested restore, PostgreSQL row-level security (isolation is currently enforced in queries and tested).

## Hosting (approved by Khaled 2026-12-11, $0 trial)
- Interface: Netlify (`netlify.toml`, base `frontend`). Env var `API_URL` = Render address. `scripts/write-redirects.mjs` proxies `/api/*` to Render so cookies stay same-site.
- API: Render free web service, Frankfurt (`render.yaml`, `backend/start.sh`: alembic upgrade → demo seed if KOPA_DEMO=1 → uvicorn). Sleeps after 15 min idle (~1 min wake).
- Database: Neon free PostgreSQL (choose AWS Frankfurt region).
- Render env: DATABASE_URL (Neon), APP_ORIGIN (exact Netlify https address, no trailing slash), KOPA_DEMO_PASSWORD (Khaled's own; public default DemoOnly123! must not be used online).
- Simulated locally on PostgreSQL 16: start script, migrations, secure cookie, origin check, restart without duplicate seed — all OK. LIVE 2026-12-11: https://kopa-clink.netlify.app (owner login works, demo data, fake only). Sudan reachability still unverified. Neon password was exposed in a screenshot — Khaled advised to reset it.
- GitHub repo khaledidres2-cpu/kopa: v0.4 pushed 2026-12-11 (old v0.1 upload kept in history via merge). Claude GitHub app installed; Claude can push. Recommend the repo be private.

## After the trial (Khaled, 2026-12-11)
Khaled will pay for an official domain and larger storage once the trial ends. Before that: confirm costs with him first; move API off the sleeping free instance, upgrade Neon in place (billing change, no data migration), set up backups + tested restore, private repo, custom domain on the interface (APP_ORIGIN must then be updated).

## Next
1. Test the live trial from Sudan; Khaled resets Neon password.
2. Continue Phase 1: users screen + setup wizard, then patient file, calendar, waiting-room screen.
