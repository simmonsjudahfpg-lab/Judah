#!/usr/bin/env python3
"""Dump the Turso database to a local SQLite file for private backup.

Reads TURSO_DATABASE_URL and TURSO_AUTH_TOKEN from the environment only and
never prints them. Output path comes from the first argument or
RIVL_BACKUP_PATH.

The dump contains user emails and password hashes. Store it ONLY in private
storage -- never in this public repo, GitHub Actions artifacts, or releases.
"""
import os
import sqlite3
import sys
from pathlib import Path


def main():
    url = os.environ.get('TURSO_DATABASE_URL', '').strip()
    token = os.environ.get('TURSO_AUTH_TOKEN', '').strip()
    if not url or not token:
        print('FAIL: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN not set', file=sys.stderr)
        return 1
    out = Path(sys.argv[1] if len(sys.argv) > 1 else os.environ.get('RIVL_BACKUP_PATH', '')).expanduser()
    if not str(out) or str(out) == '.':
        print('FAIL: give an output path as an argument or set RIVL_BACKUP_PATH', file=sys.stderr)
        return 1
    if out.exists():
        print(f'FAIL: {out} already exists; refusing to overwrite a backup', file=sys.stderr)
        return 1
    out.parent.mkdir(parents=True, exist_ok=True)

    import libsql
    src = libsql.connect(url, auth_token=token)
    dst = sqlite3.connect(out)
    try:
        tables = src.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
        total_rows = 0
        for name, sql in tables:
            if sql:
                dst.execute(sql)
            rows = src.execute(f'SELECT * FROM "{name}"').fetchall() or []
            if rows:
                placeholders = ','.join('?' * len(rows[0]))
                dst.executemany(f'INSERT INTO "{name}" VALUES({placeholders})', rows)
            total_rows += len(rows)
            print(f'{name}: {len(rows)} rows')
        for (sql,) in src.execute(
            "SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name"
        ).fetchall():
            dst.execute(sql)
        dst.commit()
    except Exception:
        dst.close()
        out.unlink(missing_ok=True)
        raise
    finally:
        src.close()
    dst.close()
    print(f'Backup written to {out} ({len(tables)} tables, {total_rows} rows). Keep it in private storage only.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
