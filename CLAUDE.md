# Kopa — project record (read this first)

Dental clinic management SaaS (multi-tenant). Kopa (Sudan) is the first clinic. Owner: Khaled (not a developer — explain in simple Arabic, run commands yourself, list manual steps exactly). Reply to him in Arabic only, with no English words at all.

## Approved decisions
- Five-phase plan from the original brief. One phase at a time; tests + how-to-try + owner approval after each; git commit after each successful step.
- Stack: FastAPI + PostgreSQL + SQLAlchemy + Alembic; React + TypeScript + Vite + Tailwind.
- Original Kopa logo, green `#05533d` / gold `#b28b3c`. Arabic (RTL) + English. IBM Plex Sans Arabic bundled locally (@fontsource), no runtime font download.
- Currency SDG with optional USD and editable exchange rate saved per invoice (Phase 3).
- Clinic timezone stored per clinic (default `Africa/Khartoum`). Times sent without a zone are read as clinic time; the API always returns UTC; the UI displays in clinic time.
- Layout (Khaled, 2026-12-11): home = today only; rooms live in Settings; patients have their own page; a new patient is entered in ONE window with everything (details, medical history, allergies, attachments). `POST /api/patients` accepts details + medical + allergies together (medical parts need patients.medical.edit); attachments upload right after.
- Duplicate patients: API returns 409 `possible_duplicate` with matches (Arabic spelling variants, phone formats incl. +249 / Arabic digits); reception may confirm with `confirm_not_duplicate`.
- **Trial period must cost $0** (Khaled, 2026-12-11). Hosting approved — see "Hosting" below.
- No paid services, no real patient data, no integration shown as working unless it is.
- Attachments during the $0 trial are stored in PostgreSQL (attachment_blobs), never public; move to object storage when Khaled pays for hosting (storage is isolated in patient_file.py upload/download).
- Permissions: clinics that saved permissions keep their choices; permissions added later get their defaults (`_known` list in Tenant.role_permissions). Reception may record medical history by default (intake form); accountant sees no medical data.
- PDental (pdental.org) reviewed 2026-12-11 as a functional reference only. Khaled: "understand the idea, keep our identity, improve where possible". Adopted into the plan: (1) default assistant per doctor [done], (2) owner-configurable role permissions [done], (3) periodontal chart → Phase 2, (4) multi-step treatments with per-step progress/payment + auto lab order/prescription/follow-up/consent → Phase 2, (5) e-signed online quotes + installment calculator → Phase 3, (6) auto stock deduction on completed procedures + shortage/expiry forecast → Phase 5, (7) broader audit log (views, prints, exports) → gradually. HR/payroll → possible Phase 6 after the five phases. Not relevant: Saudi ZATCA/NPHIES, aesthetics/dermatology module.

## Code layout
- `backend/app/config.py` settings from env · `models.py` tables · `deps.py` auth/role/tenant/audit helpers
- `backend/app/permissions.py` permission catalog, defaults, per-clinic overrides (Tenant.role_permissions JSON)
- `backend/app/routers/` one file per area: auth, rooms, patients, appointments, audit_log, users (staff + permissions, owner only), clinic (profile, logo in DB, working hours, USD rate, share options, payment methods, setup-complete), services (price list + Excel import/template, all-or-nothing), commissions (append-only doctor share rules), patient_file (details, medical history checklist, allergies soft-removed, attachments with byte-sniffed type, 8 MB/file, clinic quota KOPA_ATTACHMENT_QUOTA_MB default 300, owner-only soft delete, every download audited, visits)
- `backend/migrations/` Alembic (0001 initial schema, 0002 permissions/assistants, 0003 clinic setup — has server defaults + default payment methods for existing clinics, 0004 patient file). `seed_demo.py` fake data (KOPA_DEMO=1 only). `demo.py`/`preview.py` local SQLite preview.
- `frontend/src/` `api.ts`, `i18n.tsx` (all text, AR/EN), `types.ts`, `App.tsx` (sidebar + pages + top-bar New patient / New appointment), `TodayPage` (home: today's visits per room + counters), `RoomsPanel` (used only in Settings), `UsersPage`, `PermissionsPage`, `AccountPage`, `components/setup/*` (SetupPage = 6-step wizard for owners until finished, then the Settings page), `components/patient/*` (PatientsPage list, NewPatientDialog = one window with collapsible details/medical/allergies/attachments, PatientFilePage with tabs + AllergyBanner, QuickSearch in the top bar), `components/calendar/*` (CalendarPage day-by-room/doctor, week, month; BookingDialog with inline new patient; AppointmentDialog with status + reschedule), `lib/clinicTime.ts` (clinic-timezone date maths, week starts Saturday), `lib/visitFlow.ts` (status buttons, shared)
- Visit state rules live in `routers/appointments.py` (TRANSITIONS) and are mirrored in `frontend/src/lib/visitFlow.ts`. `GET /api/appointments?date_from&date_to` takes clinic-local days (to exclusive, max 62); `POST /api/appointments/{id}/move` reschedules booked/waiting visits with the same conflict check (`find_conflict`).

## Tests
`cd backend && python -m pytest -q` (SQLite). Set `KOPA_TEST_PG_URL=postgresql+psycopg://...` to also run every test on PostgreSQL plus the migration check.
Last run 2026-12-11: 90 passed on SQLite + PostgreSQL 16 (incl. migrations 0001-0004; live-upgrade simulations of 0003/0004 on DBs with existing data OK). Frontend `npm run build` passes. Browser check done (login, duplicate warning, booking in clinic time from a Dubai-timezone browser, status change, EN/dark, mobile login).

## Status
Phase 1 in progress (not accepted). Done: appointments calendar (day by room or doctor, week, month; click empty slot to book; details popup with status steps and rescheduling; clinic hours shade closed days), full patient file (details, medical history, allergies with red warnings in lists/appointments, protected attachments, visit history), quick patient search in the top bar, clinic setup wizard (clinic details + logo + working hours + USD rate, rooms, staff, services/prices with Excel import, doctor shares with history, payment methods) reusable as Settings, staff management (owner adds/edits/disables staff, resets passwords; everyone changes own password), configurable role permissions enforced in the API, default assistant per doctor auto-added to bookings (assistants see only their appointments), sidebar navigation, login with rate limiting, sessions, tenant isolation (tested), rooms (owner adds), patients (search, duplicate warning), booking with overlap prevention, visit statuses with role rules, audit log with details, PostgreSQL + Alembic.
Not done in Phase 1: super-admin panel + subscriptions, waiting-room TV screen + queue numbers + live updates, PWA/offline, revenue/charts on the dashboard (Phase 3), backups + tested restore, PostgreSQL row-level security (isolation is currently enforced in queries and tested).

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
2. Continue Phase 1: waiting-room TV screen with queue numbers, sound and live updates (+ reception queue controls: next, reorder, skip, undo; doctor 'end session' alert), then PWA/offline, dashboard, super-admin.
3. Live DB was seeded before assistant/accountant demo users existed: create them from the Staff screen when testing online.
