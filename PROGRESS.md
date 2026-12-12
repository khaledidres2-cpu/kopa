# Phase 2 — progress (short log)

Restore point before Phase 2: commit `3c17f1c` (Phase 1 as accepted + Khaled’s backup edit). Tag `phase1-accepted` exists locally; pushing tags is refused by this environment.
Documents/PDF: printed from the browser (“Print → Save as PDF”): $0, no server load, correct Arabic shaping.
E-signatures: recorded in-app; NOT presented as legally certified until Khaled confirms local legal requirements.

| # | Unit | Status |
|---|------|--------|
| 1 | Interactive dental chart (FDI, permanent/primary/mixed, surfaces + roots, multi-select, colours/symbols, tooth details + history, X-ray links, before/after by date, undo/redo, draft recovery, approve batch, print) | ✅ 2026-12-11 |
| 2 | Central libraries: diagnoses, procedures↔price list, medications, labs, note snippets, treatment templates, post-op instructions, consent forms; search, favourites, most used | ✅ 2026-12-11 |
| 3 | Treatment plans: alternatives, phases/sessions/steps, priority, cost, duration, progress, templates on selected teeth, patient acceptance, doctor-approved completion → chart + record, billing-ready items, drafts (lab order / appointment / follow-up) | ✅ 2026-12-11 |
| 4 | Prescriptions (simple, Khaled's choice): doctor writes medicine + dose freely, allergy warning, void with reason, print | done |
| 5 | KOPA Smart Lab Management Center (full, Khaled's spec) | done |
| 6 | Periodontal chart + root canal records | done |
| 7 | Medical timeline + documented corrections | done |
| 8 | Consents signed on screen + documents | done |
| 9 | Doctor workspace | done |
| 10 | KOPA Smart Engine (rules) + clinical reports + worklist | done |
| 11 | Final review: offline + backup coverage, full regression | done |

## Unit 1 notes
- Table `tooth_findings` (migration 0011, with clinic isolation policy); `patients.dentition`; `attachments.teeth`.
- Saved marks are never edited: complete (planned→completed), auto-resolve (filling→caries on overlapping surfaces, crown→caries/fracture, root canal→periapical, extraction→adds “missing”, implant clears missing/extraction), or remove WITH reason. `GET /chart?at=` rebuilds any past date.
- Permission `clinical.edit` (doctors by default). Drafts on device: `lib/drafts.ts` (`kopa.draft.<user>.*`, wiped at sign-out).
- Backup restore test now runs on PostgreSQL 18.
- Tests: tests/test_chart.py (6) + affected suites on SQLite + PostgreSQL; browser-checked.

## Unit 2 notes
- One table `library_items` (kind + validated JSON per kind) + per-person `library_favorites` (migration 0012, isolation policies). Archived, never deleted.
- Prices are not duplicated: a procedure links to the price list (`service_id`) and shows its live price.
- Order: favourites → most used (`mark_used()` for later units) → name. Arabic-variant search, all words must match.
- Starter content (owner button): Arabic diagnoses, procedures (auto-linked to price list by name, with aftercare + consent links), 7 common medicines, aftercare, 4 consents, notes, 2 templates; only for empty sections; all marked “needs review” until a person saves them.
- Permission `library.edit` (doctors by default). Tests: tests/test_library.py (4) on SQLite + PostgreSQL; browser-checked.

## Fix 2026-12-11 (Khaled: "the system feels disconnected")
- Cause: the doctor's browser was running an OLD saved copy of the interface (no chart tab, no Libraries); data itself was shared correctly.
- Added: update notice on every open screen when a new version is published (checks on return to the window + every 15 min; auto-reload on the sign-in screen).
- Medical history now saves itself (ticks at once, typing after a pause) with a visible status; shows who updated it last.
- Patient file and dental chart reload when you come back to the window or switch tabs, so each account sees the others' work.

## Unit 3 notes
- Tables treatment_plans / treatment_items / care_tasks (migration 0013, isolation policies). Shared logic in app/clinical.py.
- Alternatives share alt_group; accepting one declines the rest. Proposals never touch the chart; acceptance puts planned marks on it (re-using a matching mark the doctor already drew) and prepares tasks: consent to sign, lab order (procedure.needs_lab).
- Item price/currency snapshotted from the price list; editable only while proposed (409 price_locked after acceptance).
- Completion (plan screen OR chart) keeps both in sync, resolves chart problems, and prepares aftercare-print + follow-up-booking tasks (due = today + follow_up_days, booking window opens on that date). Cancel/close needs a reason and removes the linked marks.
- `GET /patients/{id}/billable` = completed, unbilled items for the finance phase (nothing billed now).
- Tests: tests/test_plans.py (3) on SQLite + PostgreSQL; browser-checked (template on tooth 36, surfaces, alternatives, acceptance, completion, follow-up booking, chart sync, print).

## Libraries upgrade (Khaled's brief, sections 1–4 + start of 5; the file he sent was cut off there)
- Dashboard: 6 live KPIs, 8 cards (icon, description, total/active/archived/to-review, quick add), recently used + recently edited.
- One search across all 8 libraries + per-library instant search, all on the device (`GET /library/all` once): Arabic/English name, code, category; ignores hamza variants and tashkeel; highlights matches.
- Per-library tables with their own columns: sort, status/category/kind filters, saved personal filters, show/hide columns, multi-select + bulk (favourite, reviewed, archive, reactivate), quick-action menu, pages of 25, table/cards toggle. Preferences per person on the device.
- Side-panel editor: grouped fields, live checks (required, ranges, exact duplicate blocked, similar names warned), preview (consent/instructions filled with sample values), draft auto-save + restore, copy as new, unsaved-changes warning, created/edited by & when, readable change history (audit), where-used links.
- Template builder: phases as columns, sessions inside, drag-and-drop + ↑↓/phase buttons (touch/keyboard), add steps from the library, live totals (steps, phases, minutes, price).
- Backend: migration 0014 (library created_at, updated_by), fields name_en/code on every kind, step `session`, `/library/all`, `/{id}/history`, `/{id}/links`, `/library/bulk`. Tests: test_library.py (+1). Browser-checked.

## Premium odontogram (Khaled's brief) — interface only, no database change
- Original anatomical SVG (`lib/anatomy.ts`): per-type crowns (incisors upper central/lateral/lower, canines, premolars, molars with rounded cusps, bulbous primary molars), roots per tooth (upper first premolar 2, upper molars 3, lower molars 2, primary molars thin/splayed), enamel/dentine shading, cusp detail, CEJ line. `toothModel()` = per-tooth arch/quadrant/type/roots/surfaces, the shared source for a future 3D view (FDI kept).
- Caries/fillings drawn on the real crown area (mesial/distal/biting surface, clipped to the crown) plus the five-surface square. Status never by colour alone: planned dashed/striped, existing dotted fills, completed ✓ next to the number. Separate layers with show/hide in the legend. Note on screen: general illustration, not patient X-ray.
- Workspace: chart takes the full width; toolbar (dentition, jaw upper/lower/both, select, zoom −/+/reset, isolate selected tooth enlarged, full screen, compare date, undo/redo, print); side panel = palette (central-library diagnoses/procedures with favourites/most used first, or raw symbols) + tooth details/history/images. Hover tooltip (number, name, records). Zoom also Ctrl+wheel / pinch, drag to pan; touch-sized targets.
- A procedure picked from the library can be sent straight to an open treatment plan or a new one from the chart.
- Comparison: changed teeth framed on both charts + list of changes since the date (recorded/done/treated/removed, who, when); prints with the comparison.
- Kept: approve, undo/redo, draft recovery, history, permissions, smart links, sync. Browser-checked (chart, palette, add-to-plan, layers, jaw, zoom, isolate, compare, plans screen).


## Unit 4 — Prescriptions (simple) — done 2026-12-11
- Khaled chose the simple form: the doctor writes each medicine and its dose/route/duration as free text; the system suggests nothing, no templates.
- Only a user with role doctor + clinical.edit writes; reception/owner view and print; only the writer voids (reason required, kept). No edits.
- Allergy warning (409 allergy_warning, 'save anyway' recorded on the prescription + audit): word match ignoring the Arabic article, plus library medicines recognised by their name/generic word (amoxicillin → penicillin).
- Print from the browser (clinic logo, patient, ℞, doctor, signature line); every print audited. Unfinished prescription kept as a device draft.
- Migration 0015 (prescriptions + isolation policy). Tests: test_prescriptions + affected (34 passed on SQLite + PostgreSQL). Browser-checked (doctor, warning, draft, print, void, reception view).

## Hosting change — 2026-12-11
- Netlify free credits exhausted → deploys paused. Interface now built and served by the Render service itself ($0). Verified locally on PostgreSQL with start.sh: pages, /display links, assets, sw.js no-cache, unknown /api → 404 JSON, foreign origin refused, login + prescriptions flow.

## Price list in two languages — 2026-12-11
- Khaled's price list (265 services, 'عربي | English' in one cell) stayed Arabic in the English interface. Services now have name_en + category_en (migration 0016, which also splits names already saved with '|'). Import splits 'عربي | English' or reads 'الاسم بالإنجليزية'/'التصنيف بالإنجليزية' columns; tatweel removed; template has the new columns; manual add/edit has the English fields.
- English interface shows English names (when given) in the price list, doctor shares, library procedure link, library pickers, chart palette and treatment plans (+ print). Tested: import/split/re-import, migration on existing data (PostgreSQL), browser import of the real file then switch to English.

## Unit 5 — KOPA Smart Lab Management Center — done 2026-12-12
- Tables lab_orders + lab_events (migration 0017, isolation policies; attachments.lab_order_id, treatment_items.lab_order_id). Order no. LAB-000123 per clinic; device client_key makes a resend the same order.
- Statuses draft → ready → at_lab → in_production → received → try_in → fitted, plus needs_adjustment / remake / cancelled, with undo steps. Doctor-only: approve, fit, adjustment, remake. Reception/assistants: send, production, receive, book try-in. Every move/QC/cost/stage/note/edit is an event (who, when, attempt).
- Automation: accepting a plan prepares ONE draft per lab procedure with all its teeth (items linked, never doubled; the old 'lab_order' care task is replaced). Cancelling a plan cancels its drafts; work already at the lab gets a note. Fitting completes the linked plan items + chart marks. Due date from the lab's turnaround. Nothing is booked/cancelled automatically: try-in is suggested (day after receipt) and booked by a person; the visit is linked to the order.
- QC at receipt and try-in (material, shade, integrity, specs, clinical; ok/not ok/n.a.), reasons with quick picks, remake with who pays + cost; attempts counted, history kept.
- Costs: agreed (copied from the service lab cost × units, never follows price changes), actual, extra, currency; lab.costs permission only; not debts or expenses.
- Alerts computed on request (no background jobs): late, try-in within 2 days not back, back without try-in, drafts for the doctor; home-screen banner once per visit.
- Figures from real records: per lab and per work type — orders, avg days, on-time %, late %, remake %, reasons, total/avg cost, remake cost by responsible party; printable lab statement.
- Interface: board (drag & drop + buttons; refused drops explain why), table (sort), calendar (due dates + try-ins), filters/search, side drawer (stepper, actions, details, stages, try-in, linked items, files incl. STL/PLY/OBJ scans checked by content, costs, timeline, notes), new-order window (patient, procedure → name/type/cost, lab, teeth from chart or whole arch, visual VITA classic/3D-Master shade guide with several shades, materials, specs, stages), patient-file Lab tab, plan items show a lab badge. Documents: work order, delivery/receipt, adjustment/remake request, status report, statement — logo, QR with the order number only, minimum patient data.
- Permissions lab.view / lab.manage / lab.costs (accountant: costs + figures only). Offline: new lab orders go to the outbox (same key → no double).
- Tests: test_lab (2) + affected (plans, permissions, patient file, RLS, migrations) on SQLite + PostgreSQL; migration on a DB with data. Browser: full cycle by doctor/reception/owner, drag & drop, QC, remake, try-in booking, fitting → plan + chart, prints, stats, table/calendar/search, English/dark, mobile, offline create.

## Unit 6 — Periodontal chart + root canal records — done 2026-12-12
- Tables perio_exams + endo_records (migration 0018, isolation policies). Data per exam/record as checked JSON; device key makes a resend the same record.
- Perio: 6 sites per tooth (pocket 0–15, margin −5..15, bleeding, plaque, pus), mobility 0–3, furcation 0–3 (molars only), missing/implant. Fast keyboard entry (digit → next site, 1+digit = 10–15, minus for overgrowth, B/P/S by key position so Arabic keyboards work, arrows), touch entry, autosave every 1.5 s + device copy (power cut / offline safe). Drawing per arch (two views) with red margin and blue pocket lines. Live figures (bleeding %, plaque %, mean depth, sites ≥4/≥6, max attachment loss, mobile/furcation teeth) + 2017 staging HINT only. Compare with an earlier final exam (figure changes, cells that worsened/improved by ≥2 mm). New exam copies missing teeth/implants only. Draft → doctor approves (locked) → void with reason. Print.
- Endo: one open record per tooth; tests (cold, heat, EPT, percussion, palpation, bite, swelling, sinus tract, mobility, probing, control tooth), AAE pulpal + periapical diagnoses chosen by the doctor, radiograph notes, canals (usual canals suggested per tooth type; WL, reference, master file, taper, obturation, status), visits log, plan, prognosis; drawing of the tooth with each canal on its root (open/filled/calcified). Closing needs both diagnoses; closed = locked; void with reason. Every save audited with what changed. Print.
- Doctor-only: approve perio, close/void records. clinical.edit to enter. View with patients.medical. Doctors see own patients only.
- Tests: test_perio_endo (2) + RLS/migrations on SQLite + PostgreSQL; migration on a DB with data. Browser: keyboard charting incl. 12 and −2, autosave, reload, approve/lock, compare, endo full cycle, English, reception read-only.

## Units 7 + 8 — Timeline with documented corrections, consents — done 2026-12-12 (built together at Khaled's request)
- Migration 0019: clinical_notes + consent_forms (isolation policies).
- Timeline (patient file tab): visits, chart marks (recorded/done/removed with reason), plans and done procedures, prescriptions, lab orders, approved perio exams, root canal records, files, allergies, medical-history updates, notes, consents — one query per source, newest first, grouped by day, filter by type, print. Every void/removal/correction is shown next to the original (reason, who, when). Viewing is audited.
- Clinical notes: never edited; a correction is a new note with the reason (author or owner), the original stays struck through and marked corrected; void with reason. Device key: a resend is not a second note.
- Consents: prepared from the consent library with patient/doctor/procedure/date/clinic filled in, text frozen with a SHA-256 fingerprint; signing checks the fingerprint (text shown = text signed), drawn PNG signature (finger/stylus/mouse, size-checked), patient or guardian (+ relationship, if the form allows), "read and understood" confirmation, witness = the staff member; then locked. Refuse with reason; withdraw (doctor/owner) with reason. Consent tasks from accepted plans have a Sign button and are closed by the signature. Printable with logo, signature, witness, fingerprint and the legal note (validity depends on local law).
- Tests: test_records (2) + affected (plans, RLS, migrations) on SQLite + PostgreSQL; migration on a DB with data. Browser: note + correction, filters, sign from plan task, print, withdraw → shown in timeline, reception read-only.

## Units 9 + 10 — Doctor workspace, Smart Engine, reports — done 2026-12-12 (built together at Khaled's request; no migration)
- routers/insights.py. Smart Engine = fixed rules over the clinic's records, computed on request, never acting: allergies; anticoagulants/bleeding disorder, bisphosphonates, radiotherapy × planned extraction/implant/surgery; heart disease / hypertension / diabetes × invasive work; pregnancy; smoker × implant; consents waiting; overdue follow-ups; accepted plan with no upcoming booking; lab work not back before a fitting; lab drafts; root canal open > 30 days; perio recall (active disease, ≥ 3 months) / perio screening (diabetes or smoking, no exam). Each alert has level, text and the tab to open.
- GET /patients/{id}/brief: alerts + next plan items + open tasks + lab orders + last notes + last prescription + last perio + open root canals. Doctor home: workspace under the patient in the chair (fetched once per patient, not polled) with one-click buttons to chart/note/prescription/perio/endo/consents/lab. Patient file shows the alerts strip under the allergy banner; "open" jumps to the tab.
- Reports page (sidebar): follow-up worklist (patients with plans/tasks/open endo/visits in 7 days, capped 300, filter by level) and clinical report for a period (visits, patients seen, new patients, no-show %, procedures, top procedures/diagnoses/drugs, plan acceptance, consents, perio, endo, lab, per-doctor table; print). New permission reports.view (doctors by default, own numbers only); owner sees all.
- Tests: test_insights + permissions/RLS on SQLite + PostgreSQL. Browser: doctor calls + starts session → workspace with 6 alerts and plan steps, tab jumps, patient-file alerts, worklist, own-only report, owner report.

## Unit 11 — Phase 2 final review — done 2026-12-12
- Full regression: 183 tests passed on SQLite + PostgreSQL 16 (non-superuser BYPASSRLS role, clinic isolation enforced). All four Phase 2 browser runs (lab, perio/endo, timeline/consents, doctor workspace/reports) re-run against PostgreSQL through start.sh (the live path): no page errors.
- Backup: backup_and_verify.sh run on a PostgreSQL database filled with Phase 2 data → encrypted file, restored into a scratch database, all 32 tables' row counts identical, `alembic check` clean. The table list is read from the database, so new tables are always covered; attachments (incl. lab scans) live in attachment_blobs, inside the backup.
- Upgrade path: Phase 1 restore point (3c17f1c, migration 0010) with data → current head 0019: OK, `alembic check` clean.
- Offline coverage of Phase 2: new lab orders and clinical notes queue in the outbox (device key → never doubled); perio charting, root canal records, prescriptions and treatment-plan drafts keep a device copy and send when back. Need a connection (by design): signing consents, approving/closing records, lab status moves, reports.
- Phase 2 = units 1-11 done; waiting for Khaled's acceptance. No Phase 3 work without approval.

## Unified Smart Workspaces (2026-12-12, before Phase 2 acceptance)
- Server: `GET /api/workspace` (role-aware counts/lists, no medical details for reception, owner sees clinic + storage + subscription + latest actions); brief gains `plan_progress`. Test: tests/test_workspace.py (SQLite + PostgreSQL).
- Interface: shared kit (Kit.tsx), Clinical Studio for doctors, owner executive home, reception follow-up panel, assistant home, notification bell, unified search (patients + LAB codes, favourites, recent), shortcuts. No DB change.
- Checked in a browser: every owner KPI opens its page; studio tools open and close without stopping the session timer; bell and LAB search open the lab order; Alt+N; English/dark; mobile. No page errors.

# Phase 3 — Finance (started 2026-12-12 at Khaled's request while he sleeps; he approved moving on)
Plan (units): 1 invoices + payments + receipts verification · 2 quotes with online e-signature + installments · 3 expenses, daily close, doctor shares, finance reports · 4 interface (patient account tab, finance page, accountant workspace, public quote page) · 5 review + one push.
- Unit 1-3 (server): invoices, payments + transfer verification + duplicate checks, balances, quotes + private-link signature + instalments, expenses, daily close, summary, doctor shares. tests/test_finance.py (3 scenario tests, SQLite + PostgreSQL). Full suite 191 passed on both. Backup/restore OK with 39 tables.
- Unit 4 (interface): patient Account tab, Finance page (8 tabs), accountant home, owner finance KPIs/alerts, bell items, public quote page with finger signature. Browser-checked end to end (bill completed work, cash + Bankak with screenshot, duplicate warning, quote with 3 instalments, patient signs on a phone from the link, link closes, accountant verifies, daily close, reports, shares, expenses, English/dark). No page errors.
- Assumptions for Khaled to confirm: signing a quote does not accept the treatment plan; transfers always wait for verification; doctors have no finance access by default; finance is online-only.
- Checkout (Khaled's request): money strip in every patient file, doctor price on completion, one-step bill & pay (0 paid still invoices). Tested + browser-checked.
- Phase 3 gaps from the original brief: configurable tax (Settings → payment methods; migration 0021; tax excluded from doctor shares), patient statement with running balance (printable), doctor performance + no-show rate in finance reports. Tested + browser-checked.

# Phase 4 — CRM & growth (built 2026-12-12 overnight; Khaled asked to finish the whole system)
- `routers/crm.py` + migration 0022 (leads, lead_activities, contact_logs, booking_requests, visit_ratings; tenant: phone_country_code, message_templates, recall_months, booking link/days/note). Permissions crm.view / crm.manage (reception both by default).
- Leads board (drag between stages; lost needs a reason; 'won' only after registering as a patient with the usual duplicate check). WhatsApp buttons everywhere they help (patient file, appointment reminder, balance reminder, recall, leads, booking requests, rating): editable ready message from the clinic's templates, opens wa.me, logs the contact — nothing is sent automatically.
- Recall list (last completed visit older than N months, no upcoming booking, last recall contact). Online booking page /book/<link> (owner turns on, new link stops the old one; free times from working hours + bookings; honeypot + max 2 pending per phone; reception confirms → patient (duplicate check) + appointment (overlap warning)). Ratings: QR / WhatsApp link per finished visit (14 days, one rating), public /rate/<link>, report with average, per doctor, comments.
- Tests: tests/test_crm.py (SQLite + PostgreSQL). Browser-checked: owner turns on booking → patient books from a phone → reception confirms; lead added, dragged, registered as patient, WhatsApp message; rating QR → patient rates from phone → owner sees 5★.

# Phase 5 — Operations (built 2026-12-12 overnight)
- `routers/operations.py` + migration 0023: inventory by batch with expiry, automatic supplies on completed procedures (soonest expiry first, shortage recorded), alerts + forecast + suggested order; staff tasks; attendance with owner corrections.
- Tests: tests/test_operations.py. Full suite 206 passed on SQLite + PostgreSQL; migrations down/up clean; backup/restore with 50 tables OK. Browser-checked: add item, receive with expiry, procedure supplies, alerts on the owner home, task to reception shows on her home, check-in.

## 2026-12-12 — Design system pilot (UX brief)
- Design tokens + components + grouped collapsible sidebar; patient file rebuilt into 5 groups with a compact header and a
  guided visit path; accounts & payment redone (side sheets, live totals, initial payment before treatment, ledger).
- Backend: account plans carry status; checkout attaches on-account credit to the invoice (test added).
- Checked: Arabic/English, light/dark, desktop 1440 / phone 390 (no horizontal overflow), full visit path in the browser.
- Awaiting Khaled's approval before applying to other screens.
- 2026-12-12: design applied to the whole system (legacy.css bridge + tokens in style.css); all pages checked AR/EN, light/dark, phone.
- 2026-12-12: KPI boxes grow with large amounts (currency as small suffix, flexible row); audit labels translated for finance/stock/CRM actions.
