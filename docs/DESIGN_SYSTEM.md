# KOPA Design System (pilot, 2026-12-12)

Status: pilot (shell, patient file, accounts & payment) approved by Khaled 2026-12-12 and applied to the whole system the
same day through `design/legacy.css` (bridge that restyles the older building blocks from the tokens) — no functional change.

## 1. Evaluation of the old interface (what was wrong)
- No shared foundation: colours, sizes and spacing hard-coded per screen (`style.css` ~ one file, many one-offs);
  three button styles, four card styles, tables styled per page.
- Navigation: one flat list of ~16 items, no grouping, no icons hierarchy, no collapse; on mobile it pushed content.
- Patient file: 14 tabs in one row, the header repeated data shown again in tabs, actions scattered
  (several "account" entry points, duplicated badges).
- Money: a separate-feeling strip + a long account page; payment dialogs were centred modals hiding the file;
  no running total; an initial payment before treatment had no place in the flow.
- Weak hierarchy: everything the same weight, few empty/loading states, dark mode partial.

## 2. Foundation — `frontend/src/design/tokens.css`
- Brand: green scale `--brand-50…900` (`--brand-700` = #05533d Kopa green), gold accent `--gold-*` (#b28b3c).
- Roles (use these, never raw colours): `--canvas`, `--surface-1/2/3`, `--line`, `--line-strong`, `--ink`, `--ink-2`,
  `--ink-3`, `--accent`, `--accent-soft`, `--on-accent`, `--focus`.
- Semantic: `--ok`, `--warn`, `--bad`, `--info` each with `-soft` and `-line`.
- Type: IBM Plex Sans Arabic (bundled, Arabic + Latin), scale `--fs-xs…3xl`, weights 400/500/600/700.
- Spacing `--s-1…10` (4-px base), radius `--r-*`, shadows, motion (respects reduced-motion), z-index layers.
- Layout: sidebar 248 / collapsed 68, top bar 60, content max 1320.
- Dark mode = the same roles redefined under `.dark`. Legacy names (`--green`, `--bg`, `--text`…) map to roles, so old
  screens follow the theme until they are migrated.

## 3. Components — `design/ui.css` (prefix `ui-`) + React helpers
| Need | Class / component |
|---|---|
| Buttons | `.ui-btn` + `primary` `soft` `ghost` `danger` `wa`, sizes `sm` `lg`, `icon` |
| Status | `.ui-badge` (ok/warn/bad/info), `.ui-chip` (clickable signal) |
| Surfaces | `.ui-card` (`-head`, `-body`), `.ui-section` (expandable `<details>`) |
| Navigation in a page | `.ui-tabs`/`.ui-tab` (groups), `.ui-subtabs`/`.ui-subtab` (tools in a group) |
| Progress | `.ui-steps`/`.ui-step` (done/current/skipped) — the visit path |
| Data | `.ui-table` (+ `.click` rows; stacks into cards on phones) |
| Forms | `.ui-field`, `.ui-input`, `.ui-money` (big amount), `.ui-segment` (choice), `.ui-quick` (quick chips) |
| Feedback | `.ui-note` (info/warn/bad), `.ui-empty`, `.ui-skel` (loading shimmer) |
| Menus | `components/ui/Menu.tsx` + `.ui-menu` |
| Side sheets | `workspace/Kit.tsx` `SidePanel` with `subtitle` + sticky `footer` (`.ui-sum` running totals) |
| Shell | `components/shell/Sidebar.tsx`, `design/shell.css` |

Rules: icons from lucide-react only; one primary action per area; tools open in side sheets beside the work;
no placeholder or fake buttons; every list says clearly when it is empty.

## 4. Pilot screens
1. **Shell**: grouped, collapsible sidebar (Main · Clinic · Business · Administration, filtered by permissions,
   remembered per device, drawer on phones); top bar = search ("/"), "New" menu (Alt+N / Alt+B), bell, user menu
   (account, language, theme, sign-out).
2. **Patient file**: compact header (identity, today's visit, allergy/condition/alerts/money signals, ONE contextual
   action, WhatsApp, more-menu) + the **guided visit path**: Check-in → Initial payment → Waiting → Examination →
   Plan & consent → Treatment → Settlement → Departure. The action button follows the path
   (Check in → Initial payment → Settle & pay → Finish visit). Five groups instead of 14 tabs:
   Overview · Medical · Treatment · Accounts · Visits & history, with sub-tools inside each.
3. **Accounts & payment**: big balance with breakdown; primary action (Initial payment / Settle & pay); unbilled work
   as a selectable table; one ledger of invoices + payments with filters; quotes and instalments folded away.
   Payment and settlement are side sheets with numbered steps and a live total
   (this visit − paid in advance = due now → paid now → left / credit).
   Backend change (small): at settlement, confirmed on-account payments (the initial payment) are attached to the
   visit invoice, so the invoice shows as paid (`finance.apply_credit`, audited `payment.apply`).

## 5. Rolling out (after approval)
Migrate one screen at a time: replace page-local classes with `ui-*`, wrap page tools in `SidePanel`, then delete the
old CSS for that screen. Order proposed: Today's line → Calendar → Patients list → Finance → Growth → Inventory/Team →
Settings.

## 6. Whole-system rollout (2026-12-12)
- `design/legacy.css`: body/type, cards, buttons, fields, badges, tables, segmented, KPIs, workspace kit, dialogs, drawers,
  page tabs (underline), one-card pages lose the outer box, mobile overflow guard (`.app-content > * { min-width: 0 }`).
- `style.css`: fixed greys/reds/ambers/greens replaced by tokens (dark-mode rules keep their tuned values).
- Patients list: initials avatar + file number.
- Checked every menu page as owner (Arabic light, English dark, phone 390 px — no sideways scrolling), every role's home,
  new patient and booking windows, sign-in.
