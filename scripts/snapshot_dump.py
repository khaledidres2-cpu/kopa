"""Dump the database and count every table's rows from the SAME snapshot (used by backup_and_verify.sh).

usage: python snapshot_dump.py <postgresql-url> <dump-file> <counts-file>
"""
import subprocess
import sys

import psycopg
from psycopg import sql

url, dump_file, counts_file = sys.argv[1:4]
with psycopg.connect(url, autocommit=False) as conn:
    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    snapshot = conn.execute("SELECT pg_export_snapshot()").fetchone()[0]
    subprocess.run(["pg_dump", url, f"--snapshot={snapshot}", "--format=custom", "--no-owner", "--no-privileges",
                    f"--file={dump_file}"], check=True)
    conn.execute("SET LOCAL row_security = off")  # the owner reads every clinic's rows (fails loudly if not allowed)
    tables = [r[0] for r in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")]
    with open(counts_file, "w") as out:
        for table in tables:
            n = conn.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))).fetchone()[0]
            out.write(f"{table} {n}\n")
    conn.rollback()
