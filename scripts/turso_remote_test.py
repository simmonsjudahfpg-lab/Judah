#!/usr/bin/env python3
"""Throwaway remote Turso proof. Reads credentials from env only; never prints them."""
import os, sys
import libsql

url = os.environ.get('TURSO_DATABASE_URL', '').strip()
token = os.environ.get('TURSO_AUTH_TOKEN', '').strip()
if not url or not token:
    print('FAIL: TURSO_DATABASE_URL / TURSO_AUTH_TOKEN not set'); sys.exit(1)

c = libsql.connect(url, auth_token=token)
c.execute('DROP TABLE IF EXISTS rivl_remote_test')
c.execute('CREATE TABLE rivl_remote_test(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, photo BLOB)')
c.execute('INSERT INTO rivl_remote_test(email, photo) VALUES(?, ?)', ('a@test', b'\xff\xd8\xff' + bytes(50000)))
c.commit()
row = c.execute('SELECT email, length(photo) FROM rivl_remote_test WHERE email=?', ('a@test',)).fetchone()
assert row and row[0] == 'a@test' and row[1] == 50003, f'read failed: {row}'
print('remote read/write/blob: OK')
try:
    c.execute('BEGIN')
    c.execute('INSERT INTO rivl_remote_test(email) VALUES(?)', ('b@test',))
    raise RuntimeError('boom')
except RuntimeError:
    c.rollback()
count = c.execute('SELECT count(*) FROM rivl_remote_test').fetchone()[0]
assert count == 1, f'rollback failed, count={count}'
print('remote transaction rollback: OK')
try:
    c.execute('INSERT INTO rivl_remote_test(email) VALUES(?)', ('a@test',)); c.commit()
    print('FAIL: unique constraint not enforced'); sys.exit(1)
except Exception as e:
    c.rollback(); print(f'remote unique constraint: OK ({type(e).__name__})')
c.execute('DROP TABLE rivl_remote_test'); c.commit()
print('TURSO REMOTE TEST PASSED')
