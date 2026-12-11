"""Clinic isolation inside PostgreSQL: row-level security on every clinic table.

Each transaction sets app.tenant_id (the signed-in person's clinic) or app.bypass='on' (sign-in lookup,
public TV link lookup, platform admin, migrations, seeding) — see app/deps.py.

Hosted databases (e.g. Neon's default owner role) often carry BYPASSRLS, which silently ignores every
policy. So the app does `SET LOCAL ROLE kopa_app` in each transaction: kopa_app is a plain role created
here, without BYPASSRLS, with only read/write rights on the tables. FORCE also covers the table owner.

Revision ID: 0010
Revises: 0009
"""
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

BYPASS = "current_setting('app.bypass', true) = 'on'"
CURRENT = "NULLIF(current_setting('app.tenant_id', true), '')::int"

# Frozen list for this migration. tests/test_rls.py checks that every table with tenant_id is covered.
CLINIC_TABLES = ("users", "rooms", "patients", "appointments", "audit_logs", "services", "commission_rules",
                 "payment_methods", "allergies", "attachments", "subscription_payments")
RULES = {
    **{t: f"{BYPASS} OR tenant_id = {CURRENT}" for t in CLINIC_TABLES},
    "tenants": f"{BYPASS} OR id = {CURRENT}",
    # File contents follow their attachment (whose own policy already limits it to the clinic).
    "attachment_blobs": f"{BYPASS} OR EXISTS (SELECT 1 FROM attachments a WHERE a.id = attachment_id)",
    # Platform administration is never visible from a clinic request.
    "platform_admins": BYPASS, "admin_sessions": BYPASS, "admin_audit": BYPASS,
}


APP_ROLE = "kopa_app"

ROLE_SETUP = [
    f"""DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
            CREATE ROLE {APP_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS;
        END IF;
        IF current_setting('server_version_num')::int >= 160000 THEN
            EXECUTE 'GRANT {APP_ROLE} TO ' || quote_ident(current_user) || ' WITH SET TRUE';
        ELSE
            EXECUTE 'GRANT {APP_ROLE} TO ' || quote_ident(current_user);
        END IF;
    END $$""",
    f"GRANT USAGE ON SCHEMA public TO {APP_ROLE}",
    f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {APP_ROLE}",
    f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {APP_ROLE}",
    # tables added by later migrations get the same rights automatically
    f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {APP_ROLE}",
    f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO {APP_ROLE}",
]


def policy_statements() -> list[str]:
    """Also used by the test setup, which builds tables directly from the models."""
    out = list(ROLE_SETUP)
    for table, rule in RULES.items():
        out += [f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY", f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
                f"CREATE POLICY clinic_isolation ON {table} USING ({rule}) WITH CHECK ({rule})"]
    return out


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return  # SQLite (local preview/tests) has no row-level security; isolation there is in the queries
    for statement in policy_statements():
        op.execute(statement)


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in RULES:
        op.execute(f"DROP POLICY IF EXISTS clinic_isolation ON {table}")
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
    # The role itself is shared by the whole server, so it stays; only its rights here are removed.
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM {APP_ROLE}")
    op.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM {APP_ROLE}")
    op.execute(f"REVOKE ALL ON ALL TABLES IN SCHEMA public FROM {APP_ROLE}")
    op.execute(f"REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM {APP_ROLE}")
