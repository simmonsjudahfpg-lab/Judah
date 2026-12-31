#!/usr/bin/env python3
"""RIVL: self-hosted fitness competition app backend.

Persistence: Turso (libSQL) when TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are
both set; otherwise a local SQLite file for development/tests. On Render the
Turso variables are mandatory -- the server refuses to start rather than
silently writing to ephemeral local storage.
"""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, unquote
from pathlib import Path
from datetime import datetime, timezone, timedelta
import os, json, sqlite3, secrets, hashlib, base64, mimetypes, re, math, uuid
from contextlib import contextmanager

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
DATA_DIR = Path(os.environ.get('RIVL_DATA_DIR', str(ROOT / 'data')))
DB_PATH = DATA_DIR / 'rivl.sqlite3'
PORT = int(os.environ.get('PORT', '8765'))
MAX_BODY = 8 * 1024 * 1024
MAX_UPLOAD = 2 * 1024 * 1024

TURSO_DATABASE_URL = os.environ.get('TURSO_DATABASE_URL', '').strip()
TURSO_AUTH_TOKEN = os.environ.get('TURSO_AUTH_TOKEN', '').strip()
USE_TURSO = bool(TURSO_DATABASE_URL and TURSO_AUTH_TOKEN)
if bool(TURSO_DATABASE_URL) != bool(TURSO_AUTH_TOKEN):
    raise RuntimeError('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must both be set (only one is set); refusing to start.')
if not USE_TURSO and os.environ.get('RENDER'):
    raise RuntimeError('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required on Render; refusing to fall back to a local database file.')
if not USE_TURSO:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def now(): return datetime.now(timezone.utc).isoformat(timespec='seconds')
def parse_dt(s):
    try:
        d = datetime.fromisoformat(s.replace('Z', '+00:00'))
        if d.tzinfo is None: d = d.replace(tzinfo=timezone.utc)
        return d
    except Exception: return None

class DictRow(dict):
    """Row supporting r['name'] and dict(r), like sqlite3.Row."""
    pass

class _Cursor:
    """Wraps a sqlite3/libsql cursor, converting tuple rows to DictRow.

    libsql has no Row factory; column names come from cursor.description.
    lastrowid/rowcount pass through unchanged.
    """
    def __init__(self, cursor):
        self._cursor = cursor
    @property
    def description(self): return self._cursor.description
    @property
    def lastrowid(self): return self._cursor.lastrowid
    @property
    def rowcount(self): return self._cursor.rowcount
    def _convert(self, row):
        if row is None: return None
        names = [d[0] for d in (self._cursor.description or ())]
        return DictRow(zip(names, row))
    def fetchone(self): return self._convert(self._cursor.fetchone())
    def fetchall(self): return [self._convert(r) for r in (self._cursor.fetchall() or [])]
    def fetchmany(self, size=None):
        rows = self._cursor.fetchmany() if size is None else self._cursor.fetchmany(size)
        return [self._convert(r) for r in (rows or [])]
    def __iter__(self): return iter(self.fetchall())

class _Connection:
    """Minimal connection wrapper shared by sqlite3 and libsql."""
    def __init__(self, conn):
        self._conn = conn
    def execute(self, sql, params=()):
        return _Cursor(self._conn.execute(sql, params))
    def executescript(self, script):
        # Split and run statement-by-statement so this also works over the
        # remote libsql connection, not only on a local file.
        statement = ''
        for line in script.splitlines(True):
            statement += line
            if sqlite3.complete_statement(statement):
                if statement.strip().strip(';').strip():
                    self._conn.execute(statement)
                statement = ''
        if statement.strip():
            self._conn.execute(statement)
    def commit(self): self._conn.commit()
    def rollback(self): self._conn.rollback()
    def close(self): self._conn.close()

def is_unique_error(e):
    """True for unique-constraint failures from sqlite3 or libsql.

    sqlite3 raises IntegrityError; libsql raises ValueError with a
    'UNIQUE constraint failed: ...' message. Other ValueErrors are not
    masked by this check.
    """
    if isinstance(e, sqlite3.IntegrityError): return True
    return isinstance(e, ValueError) and 'UNIQUE constraint failed' in str(e)

@contextmanager
def db():
    if USE_TURSO:
        try:
            import libsql
        except ImportError as e:
            raise RuntimeError('TURSO_DATABASE_URL/TURSO_AUTH_TOKEN are set but the libsql package is not installed (see requirements.txt).') from e
        raw = libsql.connect(TURSO_DATABASE_URL, auth_token=TURSO_AUTH_TOKEN)
    else:
        raw = sqlite3.connect(DB_PATH, timeout=20)
    c = _Connection(raw)
    try:
        try: c.execute('PRAGMA foreign_keys=ON')
        except Exception:
            if not USE_TURSO: raise
        if not USE_TURSO:
            c.execute('PRAGMA journal_mode=WAL')
        yield c
        c.commit()
    except Exception:
        try: c.rollback()
        except Exception: pass
        raise
    finally:
        c.close()

def init_db():
    with db() as c:
        c.executescript('''
        CREATE TABLE IF NOT EXISTS users(
          id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, username TEXT UNIQUE NOT NULL,
          display_name TEXT NOT NULL, password_hash TEXT NOT NULL, bio TEXT DEFAULT '',
          avatar_url TEXT DEFAULT '', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions(
          token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS friend_requests(
          id INTEGER PRIMARY KEY, sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,
          UNIQUE(sender_id, receiver_id)
        );
        CREATE TABLE IF NOT EXISTS friends(
          user_a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          user_b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL, PRIMARY KEY(user_a,user_b), CHECK(user_a < user_b)
        );
        CREATE TABLE IF NOT EXISTS blocks(
          blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL, PRIMARY KEY(blocker_id,blocked_id)
        );
        CREATE TABLE IF NOT EXISTS activities(
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          sport TEXT NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL,
          title TEXT NOT NULL, note TEXT DEFAULT '', proof_url TEXT DEFAULT '',
          duration_min REAL DEFAULT 0, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS challenges(
          id INTEGER PRIMARY KEY, creator_id INTEGER NOT NULL REFERENCES users(id),
          title TEXT NOT NULL, description TEXT DEFAULT '', sport TEXT NOT NULL DEFAULT 'any',
          mode TEXT NOT NULL, metric TEXT NOT NULL DEFAULT '', scoring_json TEXT NOT NULL DEFAULT '{}',
          starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'public',
          invite_code TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS challenge_members(
          challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          joined_at TEXT NOT NULL, PRIMARY KEY(challenge_id,user_id)
        );
        CREATE TABLE IF NOT EXISTS challenge_entries(
          id INTEGER PRIMARY KEY, challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
          metric TEXT NOT NULL, value REAL NOT NULL, points REAL NOT NULL,
          created_at TEXT NOT NULL, UNIQUE(challenge_id,activity_id,metric)
        );
        CREATE TABLE IF NOT EXISTS posts(
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL DEFAULT '', media_url TEXT DEFAULT '', activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reactions(
          post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          reaction TEXT NOT NULL DEFAULT 'fire', created_at TEXT NOT NULL,
          PRIMARY KEY(post_id,user_id)
        );
        CREATE TABLE IF NOT EXISTS direct_messages(
          id INTEGER PRIMARY KEY, sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL DEFAULT '', media_url TEXT DEFAULT '', created_at TEXT NOT NULL,
          read_at TEXT DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS challenge_messages(
          id INTEGER PRIMARY KEY, challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS squads(
          id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL, description TEXT DEFAULT '', invite_code TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS squad_members(
          squad_id INTEGER NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          joined_at TEXT NOT NULL, PRIMARY KEY(squad_id,user_id)
        );
        CREATE TABLE IF NOT EXISTS squad_messages(
          id INTEGER PRIMARY KEY, squad_id INTEGER NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS reports(
          id INTEGER PRIMARY KEY, reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          target_type TEXT NOT NULL, target_id INTEGER NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS uploads(
          name TEXT PRIMARY KEY, content_type TEXT NOT NULL, data BLOB NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_activity_user_date ON activities(user_id,created_at);
        CREATE INDEX IF NOT EXISTS idx_posts_date ON posts(created_at);
        CREATE INDEX IF NOT EXISTS idx_dm_pair_date ON direct_messages(sender_id,receiver_id,created_at);
        CREATE INDEX IF NOT EXISTS idx_entries_challenge ON challenge_entries(challenge_id,user_id);
        ''')
        # Add provenance columns so imported health data is traceable and deduplicated.
        activity_columns={r['name'] for r in c.execute('PRAGMA table_info(activities)').fetchall()}
        if 'source' not in activity_columns: c.execute("ALTER TABLE activities ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'")
        if 'source_id' not in activity_columns: c.execute('ALTER TABLE activities ADD COLUMN source_id TEXT')
        if 'started_at' not in activity_columns: c.execute('ALTER TABLE activities ADD COLUMN started_at TEXT')
        c.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_import_dedupe ON activities(user_id,source,source_id) WHERE source_id IS NOT NULL')
        # Upgrade early development databases that allowed only one score metric per activity.
        sqlrow=c.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='challenge_entries'").fetchone()
        normalized=(sqlrow['sql'] or '').replace(' ','').replace('\n','').lower() if sqlrow else ''
        if 'unique(challenge_id,activity_id)' in normalized and 'unique(challenge_id,activity_id,metric)' not in normalized:
            c.executescript('''
              ALTER TABLE challenge_entries RENAME TO challenge_entries_old;
              CREATE TABLE challenge_entries(
                id INTEGER PRIMARY KEY, challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
                metric TEXT NOT NULL, value REAL NOT NULL, points REAL NOT NULL,
                created_at TEXT NOT NULL, UNIQUE(challenge_id,activity_id,metric)
              );
              INSERT INTO challenge_entries(id,challenge_id,user_id,activity_id,metric,value,points,created_at)
                SELECT id,challenge_id,user_id,activity_id,metric,value,points,created_at FROM challenge_entries_old;
              DROP TABLE challenge_entries_old;
              CREATE INDEX IF NOT EXISTS idx_entries_challenge ON challenge_entries(challenge_id,user_id);
            ''')
    if os.environ.get('RIVL_DEMO', '0') == '1': seed_demo()

def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    raw = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return base64.urlsafe_b64encode(salt).decode().rstrip('=') + '$' + base64.urlsafe_b64encode(raw).decode().rstrip('=')

def verify_password(password, stored):
    try:
        a,b = stored.split('$',1)
        salt = base64.urlsafe_b64decode(a + '='*((4-len(a)%4)%4))
        expected = base64.urlsafe_b64decode(b + '='*((4-len(b)%4)%4))
        actual = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
        return secrets.compare_digest(expected, actual)
    except Exception: return False


def clean_upload_url(value):
    value = str(value or '')[:100]
    if not value: return ''
    if re.fullmatch(r'/uploads/[a-f0-9]{32}\.(jpg|png|webp)', value): return value
    raise ValueError('Attachments must be uploaded through RIVL.')

def safe_user(row):
    if not row: return None
    return {k: row[k] for k in ('id','username','display_name','bio','avatar_url','created_at')}

def seed_demo():
    with db() as c:
        if c.execute('SELECT COUNT(*) n FROM users').fetchone()['n'] > 0: return
        demo = [
          ('demo@rivl.app','demo','RIVL Demo','Start competing. Invite your friends.'),
          ('alex@rivl.app','alexfit','Alex Morgan','Runner, gym and weekend football.'),
          ('sam@rivl.app','samruns','Sam Cohen','Chasing consistent weeks.'),
          ('noah@rivl.app','noahk','Noah King','Strength and conditioning.'),
          ('mia@rivl.app','miarides','Mia Reed','Cycling, swimming and running.')]
        ids=[]
        for email,username,name,bio in demo:
            cur=c.execute('INSERT INTO users(email,username,display_name,password_hash,bio,created_at) VALUES(?,?,?,?,?,?)',
                          (email,username,name,hash_password('rivl-demo'),bio,now()))
            ids.append(cur.lastrowid)
        a,b,cc,d,e=ids
        for x,y in [(a,b),(a,cc),(a,d),(a,e),(b,cc),(b,d)]:
            lo,hi=sorted((x,y)); c.execute('INSERT INTO friends(user_a,user_b,created_at) VALUES(?,?,?)',(lo,hi,now()))
        start=(datetime.now(timezone.utc)-timedelta(days=2)).isoformat(timespec='seconds')
        end=(datetime.now(timezone.utc)+timedelta(days=5)).isoformat(timespec='seconds')
        cur=c.execute('''INSERT INTO challenges(creator_id,title,description,sport,mode,metric,scoring_json,starts_at,ends_at,visibility,invite_code,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)''',(a,'THE WEEKLY MIX','A bit of everything. Earn points across your sports.','any','allrounder','',json.dumps({'distance_km':10,'minutes':1,'steps':0.001,'reps':0.2,'volume_kg':0.002,'sessions':5}),start,end,'public','RIVL7DAY',now()))
        ch=cur.lastrowid
        for uid in ids: c.execute('INSERT INTO challenge_members(challenge_id,user_id,joined_at) VALUES(?,?,?)',(ch,uid,now()))
        sample=[(a,'running','distance_km',4.2,'Easy run',35),(b,'running','distance_km',6.5,'Tempo run',32),(cc,'krav_maga','minutes',60,'Krav Maga',60),(d,'gym','volume_kg',4200,'Strength session',55),(e,'cycling','distance_km',18,'Evening ride',48),(a,'bodyweight','reps',65,'Pull-ups and push-ups',18)]
        for uid,sport,metric,value,title,dur in sample:
            cur=c.execute('INSERT INTO activities(user_id,sport,metric,value,title,duration_min,created_at) VALUES(?,?,?,?,?,?,?)',(uid,sport,metric,value,title,dur,now()))
            aid=cur.lastrowid
            weight=json.loads(c.execute('SELECT scoring_json FROM challenges WHERE id=?',(ch,)).fetchone()['scoring_json']).get(metric,0)
            c.execute('INSERT INTO challenge_entries(challenge_id,user_id,activity_id,metric,value,points,created_at) VALUES(?,?,?,?,?,?,?)',(ch,uid,aid,metric,value,value*weight,now()))
            if uid in (a,b,cc): c.execute('INSERT INTO posts(user_id,body,activity_id,created_at) VALUES(?,?,?,?)',(uid,f'Logged {title.lower()} today. Keeping the streak alive.',aid,now()))
        c.execute('INSERT INTO friend_requests(sender_id,receiver_id,status,created_at) VALUES(?,?,?,?)',(e,a,'pending',now()))

def points_for(ch, sport, metric, value):
    if ch['mode']=='allrounder':
        if ch['sport'] not in ('any', sport): return None
        weights=json.loads(ch['scoring_json'] or '{}')
        return max(0, float(value) * float(weights.get(metric,0)))
    if metric != ch['metric']: return None
    if ch['sport'] not in ('any',sport): return None
    return max(0,float(value))

class Handler(BaseHTTPRequestHandler):
    server_version='RIVL/1.0'
    def log_message(self, fmt, *args):
        if os.environ.get('RIVL_LOG','0')=='1': super().log_message(fmt,*args)
    def send_json(self, obj, status=200):
        active=getattr(self,'_active_conn',None)
        if active is not None:
            try: active.commit()
            except Exception: pass
        raw=json.dumps(obj,ensure_ascii=False).encode()
        self.send_response(status); self.send_header('Content-Type','application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', os.environ.get('RIVL_CORS_ORIGIN','*'))
        self.send_header('Vary','Origin')
        self.send_header('Content-Length',str(len(raw))); self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff'); self.end_headers(); self.wfile.write(raw)
    def body(self):
        n=int(self.headers.get('Content-Length','0'))
        if n>MAX_BODY: raise ValueError('Request too large')
        if n<=0: return {}
        data=self.rfile.read(n)
        return json.loads(data.decode('utf-8'))
    def auth(self,c):
        hdr=self.headers.get('Authorization','')
        token=hdr[7:] if hdr.startswith('Bearer ') else ''
        if not token: return None
        h=hashlib.sha256(token.encode()).hexdigest()
        row=c.execute('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',(h,now())).fetchone()
        return row
    def require(self,c):
        u=self.auth(c)
        if not u: self.send_json({'error':'Please sign in again.'},401); return None
        return u
    def do_OPTIONS(self):
        self.send_response(204); self.send_header('Access-Control-Allow-Origin',os.environ.get('RIVL_CORS_ORIGIN','*')); self.send_header('Vary','Origin'); self.send_header('Access-Control-Allow-Headers','Authorization,Content-Type'); self.send_header('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS'); self.send_header('Access-Control-Max-Age','86400'); self.end_headers()
    def do_GET(self): self.route('GET')
    def do_POST(self): self.route('POST')
    def do_PUT(self): self.route('PUT')
    def do_DELETE(self): self.route('DELETE')
    def route(self, method):
        parsed=urlparse(self.path); path=unquote(parsed.path); qs=parse_qs(parsed.query)
        if path.startswith('/uploads/'):
            self.serve_upload(path); return
        if not path.startswith('/api/'):
            self.serve_static(path); return
        try: data=self.body() if method in ('POST','PUT') else {}
        except Exception as e: self.send_json({'error':str(e)},400); return
        try:
            with db() as c:
                self._active_conn=c
                if path=='/api/health': self.send_json({'ok':True,'app':'RIVL'}); return
                if path=='/api/register' and method=='POST':
                    email=str(data.get('email','')).strip().lower(); username=re.sub(r'[^a-z0-9_]','',str(data.get('username','')).lower())[:20]
                    name=str(data.get('display_name','')).strip()[:40]; password=str(data.get('password',''))
                    if not re.match(r'^[^@\s]+@[^@\s]+\.[^@\s]+$',email): self.send_json({'error':'Enter a valid email.'},400); return
                    if len(username)<3 or not name or len(password)<8: self.send_json({'error':'Use a username of at least 3 characters, a display name and a password of 8+ characters.'},400); return
                    try:
                        cur=c.execute('INSERT INTO users(email,username,display_name,password_hash,created_at) VALUES(?,?,?,?,?)',(email,username,name,hash_password(password),now()))
                    except (sqlite3.IntegrityError, ValueError) as e:
                        if not is_unique_error(e): raise
                        self.send_json({'error':'That email or username is already in use.'},409); return
                    uid=cur.lastrowid; token=secrets.token_urlsafe(36); c.execute('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),uid,(datetime.now(timezone.utc)+timedelta(days=30)).isoformat()))
                    self.send_json({'token':token,'user':safe_user(c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone())},201); return
                if path=='/api/login' and method=='POST':
                    ident=str(data.get('identity','')).strip().lower(); row=c.execute('SELECT * FROM users WHERE lower(email)=? OR lower(username)=?',(ident,ident)).fetchone()
                    if not row or not verify_password(str(data.get('password','')),row['password_hash']): self.send_json({'error':'Email/username or password is incorrect.'},401); return
                    token=secrets.token_urlsafe(36); c.execute('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),row['id'],(datetime.now(timezone.utc)+timedelta(days=30)).isoformat()))
                    self.send_json({'token':token,'user':safe_user(row)}); return
                if path=='/api/logout' and method=='POST':
                    hdr=self.headers.get('Authorization',''); token=hdr[7:] if hdr.startswith('Bearer ') else ''
                    if token: c.execute('DELETE FROM sessions WHERE token_hash=?',(hashlib.sha256(token.encode()).hexdigest(),))
                    self.send_json({'ok':True}); return
                user=self.require(c)
                if not user: return
                uid=user['id']
                if path=='/api/me' and method=='GET': self.send_json({'user':safe_user(user)}); return
                if path=='/api/me' and method=='PUT':
                    name=str(data.get('display_name',user['display_name'])).strip()[:40]; bio=str(data.get('bio',user['bio'])).strip()[:180]; avatar=clean_upload_url(data.get('avatar_url',user['avatar_url']))
                    c.execute('UPDATE users SET display_name=?,bio=?,avatar_url=? WHERE id=?',(name,bio,avatar,uid))
                    self.send_json({'user':safe_user(c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone())}); return
                if path=='/api/upload' and method=='POST':
                    url=self.save_upload(c,data); self.send_json({'url':url},201); return
                if path=='/api/users/search' and method=='GET':
                    q=str(qs.get('q',[''])[0]).strip().lower()[:40]
                    if len(q)<2: self.send_json({'users':[]}); return
                    rows=c.execute('''SELECT id,username,display_name,bio,avatar_url FROM users WHERE id<>? AND (lower(username) LIKE ? OR lower(display_name) LIKE ?) AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id=?) AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id=?) ORDER BY display_name LIMIT 20''',(uid,f'%{q}%',f'%{q}%',uid,uid)).fetchall()
                    self.send_json({'users':[dict(r) for r in rows]}); return
                if path=='/api/friends' and method=='GET':
                    rows=c.execute('''SELECT u.id,u.username,u.display_name,u.bio,u.avatar_url FROM friends f JOIN users u ON u.id=CASE WHEN f.user_a=? THEN f.user_b ELSE f.user_a END WHERE f.user_a=? OR f.user_b=? ORDER BY u.display_name''',(uid,uid,uid)).fetchall()
                    self.send_json({'friends':[dict(r) for r in rows]}); return
                if path=='/api/friend-requests' and method=='GET':
                    incoming=c.execute('SELECT fr.*,u.username,u.display_name,u.avatar_url FROM friend_requests fr JOIN users u ON u.id=fr.sender_id WHERE fr.receiver_id=? AND fr.status="pending"',(uid,)).fetchall()
                    outgoing=c.execute('SELECT fr.*,u.username,u.display_name FROM friend_requests fr JOIN users u ON u.id=fr.receiver_id WHERE fr.sender_id=? AND fr.status="pending"',(uid,)).fetchall()
                    self.send_json({'incoming':[dict(r) for r in incoming],'outgoing':[dict(r) for r in outgoing]}); return
                if path=='/api/friend-requests' and method=='POST':
                    other=int(data.get('user_id',0)); target=c.execute('SELECT id FROM users WHERE id=?',(other,)).fetchone()
                    if not target or other==uid: self.send_json({'error':'User not found.'},404); return
                    if c.execute('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)',(uid,other,other,uid)).fetchone(): self.send_json({'error':'This connection is unavailable.'},403); return
                    lo,hi=sorted((uid,other))
                    if c.execute('SELECT 1 FROM friends WHERE user_a=? AND user_b=?',(lo,hi)).fetchone(): self.send_json({'error':'Already friends.'},409); return
                    existing=c.execute('SELECT * FROM friend_requests WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)',(uid,other,other,uid)).fetchone()
                    if existing and existing['sender_id']==other and existing['status']=='pending':
                        c.execute('UPDATE friend_requests SET status="accepted" WHERE id=?',(existing['id'],)); c.execute('INSERT OR IGNORE INTO friends(user_a,user_b,created_at) VALUES(?,?,?)',(lo,hi,now())); self.send_json({'ok':True,'accepted':True}); return
                    if existing: self.send_json({'error':'A request already exists.'},409); return
                    c.execute('INSERT INTO friend_requests(sender_id,receiver_id,status,created_at) VALUES(?,?,?,?)',(uid,other,'pending',now())); self.send_json({'ok':True},201); return
                m=re.match(r'^/api/friend-requests/(\d+)/accept$',path)
                if m and method=='POST':
                    rid=int(m.group(1)); req=c.execute('SELECT * FROM friend_requests WHERE id=? AND receiver_id=? AND status="pending"',(rid,uid)).fetchone()
                    if not req: self.send_json({'error':'Request not found.'},404); return
                    lo,hi=sorted((uid,req['sender_id'])); c.execute('UPDATE friend_requests SET status="accepted" WHERE id=?',(rid,)); c.execute('INSERT OR IGNORE INTO friends(user_a,user_b,created_at) VALUES(?,?,?)',(lo,hi,now())); self.send_json({'ok':True}); return
                m=re.match(r'^/api/friends/(\d+)$',path)
                if m and method=='DELETE':
                    other=int(m.group(1)); lo,hi=sorted((uid,other)); c.execute('DELETE FROM friends WHERE user_a=? AND user_b=?',(lo,hi)); self.send_json({'ok':True}); return
                if path=='/api/activities' and method=='GET':
                    rows=c.execute('SELECT * FROM activities WHERE user_id=? ORDER BY created_at DESC LIMIT 100',(uid,)).fetchall(); self.send_json({'activities':[dict(r) for r in rows]}); return
                if path=='/api/activity-imports' and method=='POST':
                    source=str(data.get('source','')).strip().lower()
                    records=data.get('activities',[])
                    if source not in ('health_connect','healthkit') or not isinstance(records,list) or len(records)>200:
                        self.send_json({'error':'Choose a supported health source and send up to 200 activities.'},400); return
                    allowed_sports={'running','walking','gym','bodyweight','krav_maga','cycling','swimming','football','tennis','other'}
                    allowed_metrics={'distance_km','steps','minutes','reps','volume_kg','sessions'}
                    imported=[]; duplicates=0; rejected=0; updated_count=0; new_count=0
                    for item in records:
                        if not isinstance(item,dict): rejected+=1; continue
                        source_id=str(item.get('source_id','')).strip()[:180]
                        sport=str(item.get('sport','other')).strip().lower()[:30]
                        metric=str(item.get('metric','minutes')).strip().lower()[:30]
                        title=str(item.get('title','Imported activity')).strip()[:70]
                        note=str(item.get('note','')).strip()[:300]
                        try:
                            value=float(item.get('value',0)); duration=float(item.get('duration_min',0) or 0)
                        except (TypeError,ValueError): rejected+=1; continue
                        started=parse_dt(str(item.get('started_at','')))
                        if (not source_id or sport not in allowed_sports or metric not in allowed_metrics or
                            not math.isfinite(value) or value<=0 or value>10000000 or
                            not math.isfinite(duration) or duration<0 or duration>2000 or not started or
                            started>datetime.now(timezone.utc)+timedelta(days=1) or
                            started<datetime.now(timezone.utc)-timedelta(days=400) or not title):
                            rejected+=1; continue
                        started_iso=started.astimezone(timezone.utc).isoformat(timespec='seconds')
                        existing=c.execute('SELECT id,sport,metric,value,title,note,duration_min,started_at FROM activities WHERE user_id=? AND source=? AND source_id=?',(uid,source,source_id)).fetchone()
                        if existing:
                            same=(existing['sport']==sport and existing['metric']==metric and
                                  abs(float(existing['value'])-value)<1e-9 and existing['title']==title and
                                  existing['note']==note and abs(float(existing['duration_min'] or 0)-duration)<1e-9 and
                                  (existing['started_at'] or '')==started_iso)
                            if same:
                                duplicates+=1; continue
                            aid=existing['id']
                            c.execute('''UPDATE activities SET sport=?,metric=?,value=?,title=?,note=?,duration_min=?,created_at=?,started_at=?
                                WHERE id=? AND user_id=?''',(sport,metric,value,title,note,duration,started_iso,started_iso,aid,uid))
                            c.execute('DELETE FROM challenge_entries WHERE activity_id=?',(aid,))
                            updated_count+=1
                        else:
                            cur=c.execute('''INSERT INTO activities
                                (user_id,sport,metric,value,title,note,duration_min,created_at,source,source_id,started_at)
                                VALUES(?,?,?,?,?,?,?,?,?,?,?)''',
                                (uid,sport,metric,value,title,note,duration,started_iso,source,source_id,started_iso))
                            aid=cur.lastrowid
                            new_count+=1
                        added=[]
                        challenges=c.execute('''SELECT ch.* FROM challenges ch JOIN challenge_members cm ON cm.challenge_id=ch.id
                            WHERE cm.user_id=? AND ch.starts_at<=? AND ch.ends_at>=?''',(uid,started_iso,started_iso)).fetchall()
                        activity_metrics=[(metric,value)]
                        if duration>0 and metric!='minutes': activity_metrics.append(('minutes',duration))
                        for ch in challenges:
                            total=0.0
                            for entry_metric,entry_value in activity_metrics:
                                pts=points_for(ch,sport,entry_metric,entry_value)
                                if pts is not None and pts>0:
                                    c.execute('INSERT OR IGNORE INTO challenge_entries(challenge_id,user_id,activity_id,metric,value,points,created_at) VALUES(?,?,?,?,?,?,?)',
                                        (ch['id'],uid,aid,entry_metric,entry_value,pts,started_iso))
                                    total+=pts
                            if total>0: added.append({'challenge_id':ch['id'],'title':ch['title'],'points':round(total,2)})
                        imported.append({'activity_id':aid,'source_id':source_id,'challenge_points':added})
                    self.send_json({'imported':new_count,'updated':updated_count,'duplicates':duplicates,'rejected':rejected,'activities':imported},201); return
                if path=='/api/activities' and method=='POST':
                    sport=str(data.get('sport','other'))[:30]; metric=str(data.get('metric','minutes'))[:30]; value=float(data.get('value',0)); title=str(data.get('title','')).strip()[:70]; note=str(data.get('note','')).strip()[:300]; proof=clean_upload_url(data.get('proof_url','')); duration=float(data.get('duration_min',0) or 0)
                    allowed={'distance_km','steps','minutes','reps','volume_kg','sessions'}
                    if metric not in allowed or not math.isfinite(value) or value<=0 or value>10000000 or not title: self.send_json({'error':'Check the activity details and enter a value above zero.'},400); return
                    cur=c.execute('INSERT INTO activities(user_id,sport,metric,value,title,note,proof_url,duration_min,created_at,source,started_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',(uid,sport,metric,value,title,note,proof,duration,now(),'manual',now())); aid=cur.lastrowid
                    added=[]
                    challenges=c.execute('''SELECT ch.* FROM challenges ch JOIN challenge_members cm ON cm.challenge_id=ch.id WHERE cm.user_id=? AND ch.starts_at<=? AND ch.ends_at>=?''',(uid,now(),now())).fetchall()
                    activity_metrics=[(metric,value)]
                    if duration>0 and metric!='minutes': activity_metrics.append(('minutes',duration))
                    for ch in challenges:
                        challenge_points=0.0
                        for entry_metric,entry_value in activity_metrics:
                            pts=points_for(ch,sport,entry_metric,entry_value)
                            if pts is not None and pts>0:
                                c.execute('INSERT OR IGNORE INTO challenge_entries(challenge_id,user_id,activity_id,metric,value,points,created_at) VALUES(?,?,?,?,?,?,?)',(ch['id'],uid,aid,entry_metric,entry_value,pts,now()))
                                challenge_points+=pts
                        if challenge_points>0: added.append({'challenge_id':ch['id'],'title':ch['title'],'points':round(challenge_points,2)})
                    self.send_json({'activity':dict(c.execute('SELECT * FROM activities WHERE id=?',(aid,)).fetchone()),'challenge_points':added},201); return
                if path=='/api/challenges' and method=='GET':
                    rows=c.execute('''SELECT ch.*,u.display_name creator_name, u.username creator_username,
                      (SELECT COUNT(*) FROM challenge_members cm WHERE cm.challenge_id=ch.id) member_count,
                      EXISTS(SELECT 1 FROM challenge_members cm WHERE cm.challenge_id=ch.id AND cm.user_id=?) joined
                      FROM challenges ch JOIN users u ON u.id=ch.creator_id
                      WHERE ch.visibility='public' OR ch.creator_id=? OR EXISTS(SELECT 1 FROM challenge_members cm WHERE cm.challenge_id=ch.id AND cm.user_id=?)
                      ORDER BY CASE WHEN ch.ends_at>=? THEN 0 ELSE 1 END, ch.ends_at LIMIT 100''',(uid,uid,uid,now())).fetchall()
                    self.send_json({'challenges':[dict(r) for r in rows]}); return
                if path=='/api/challenges' and method=='POST':
                    title=str(data.get('title','')).strip()[:65]; desc=str(data.get('description','')).strip()[:240]; sport=str(data.get('sport','any')); mode=str(data.get('mode','metric')); metric=str(data.get('metric','distance_km')); visibility=str(data.get('visibility','public'))
                    allowed_sports={'any','running','walking','gym','bodyweight','krav_maga','cycling','swimming','football','tennis','other'}
                    allowed_metrics={'distance_km','steps','minutes','reps','volume_kg','sessions'}
                    if not title or mode not in ('metric','allrounder') or sport not in allowed_sports or visibility not in ('public','friends','private') or (mode=='metric' and metric not in allowed_metrics): self.send_json({'error':'Check the challenge settings.'},400); return
                    start=parse_dt(str(data.get('starts_at',now()))); end=parse_dt(str(data.get('ends_at','')))
                    if not start or not end or end<=start or end>start+timedelta(days=366): self.send_json({'error':'Choose a valid challenge period (up to one year).'},400); return
                    weights=data.get('weights',{}) if mode=='allrounder' else {}
                    if mode=='allrounder':
                        weights={k:max(0,min(100,float(v))) for k,v in weights.items() if k in allowed_metrics}
                        if not any(weights.values()): self.send_json({'error':'Add at least one scoring weight.'},400); return
                    code=secrets.token_urlsafe(5).replace('-','').replace('_','').upper()[:8]
                    cur=c.execute('''INSERT INTO challenges(creator_id,title,description,sport,mode,metric,scoring_json,starts_at,ends_at,visibility,invite_code,created_at)
                      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)''',(uid,title,desc,sport,mode,metric,json.dumps(weights),start.isoformat(),end.isoformat(),visibility,code,now()))
                    cid=cur.lastrowid; c.execute('INSERT INTO challenge_members(challenge_id,user_id,joined_at) VALUES(?,?,?)',(cid,uid,now()))
                    ch=c.execute('SELECT * FROM challenges WHERE id=?',(cid,)).fetchone(); self.send_json({'challenge':dict(ch)},201); return
                if path=='/api/challenges/join' and method=='POST':
                    code=str(data.get('invite_code','')).strip().upper()
                    ch=c.execute('SELECT * FROM challenges WHERE invite_code=?',(code,)).fetchone()
                    if not ch: self.send_json({'error':'No challenge found with that invite code.'},404); return
                    c.execute('INSERT OR IGNORE INTO challenge_members(challenge_id,user_id,joined_at) VALUES(?,?,?)',(ch['id'],uid,now())); self.send_json({'ok':True,'challenge_id':ch['id']}); return
                m=re.match(r'^/api/challenges/(\d+)(?:/(leaderboard|messages|join))?$',path)
                if m:
                    cid=int(m.group(1)); action=m.group(2); ch=c.execute('SELECT * FROM challenges WHERE id=?',(cid,)).fetchone()
                    if not ch: self.send_json({'error':'Challenge not found.'},404); return
                    member=c.execute('SELECT 1 FROM challenge_members WHERE challenge_id=? AND user_id=?',(cid,uid)).fetchone()
                    if not member and ch['visibility']!='public' and ch['creator_id']!=uid: self.send_json({'error':'Join this challenge to view it.'},403); return
                    if action=='join' and method=='POST': c.execute('INSERT OR IGNORE INTO challenge_members(challenge_id,user_id,joined_at) VALUES(?,?,?)',(cid,uid,now())); self.send_json({'ok':True}); return
                    if action=='leaderboard' and method=='GET':
                        rows=c.execute('''SELECT u.id,u.username,u.display_name,u.avatar_url,COALESCE(SUM(e.points),0) score,COUNT(DISTINCT e.activity_id) entries
                          FROM challenge_members cm JOIN users u ON u.id=cm.user_id LEFT JOIN challenge_entries e ON e.challenge_id=cm.challenge_id AND e.user_id=cm.user_id
                          WHERE cm.challenge_id=? GROUP BY u.id ORDER BY score DESC, entries DESC, u.display_name''',(cid,)).fetchall()
                        self.send_json({'leaderboard':[dict(r) for r in rows],'challenge':dict(ch)}); return
                    if action=='messages' and method=='GET':
                        rows=c.execute('SELECT m.*,u.username,u.display_name,u.avatar_url FROM challenge_messages m JOIN users u ON u.id=m.user_id WHERE m.challenge_id=? ORDER BY m.id DESC LIMIT 100',(cid,)).fetchall(); self.send_json({'messages':[dict(r) for r in reversed(rows)]}); return
                    if action=='messages' and method=='POST':
                        body=str(data.get('body','')).strip()[:500]
                        if not body: self.send_json({'error':'Write a message first.'},400); return
                        c.execute('INSERT INTO challenge_messages(challenge_id,user_id,body,created_at) VALUES(?,?,?,?)',(cid,uid,body,now())); self.send_json({'ok':True},201); return
                    if not action and method=='GET':
                        self.send_json({'challenge':dict(ch),'joined':bool(member)}); return
                if path=='/api/feed' and method=='GET':
                    rows=c.execute('''SELECT p.*,u.username,u.display_name,u.avatar_url,a.sport,a.metric,a.value,
                      (SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) reactions,
                      EXISTS(SELECT 1 FROM reactions r WHERE r.post_id=p.id AND r.user_id=?) reacted
                      FROM posts p JOIN users u ON u.id=p.user_id LEFT JOIN activities a ON a.id=p.activity_id
                      WHERE p.user_id=? OR p.user_id IN (SELECT CASE WHEN user_a=? THEN user_b ELSE user_a END FROM friends WHERE user_a=? OR user_b=?)
                      ORDER BY p.id DESC LIMIT 60''',(uid,uid,uid,uid,uid)).fetchall()
                    self.send_json({'posts':[dict(r) for r in rows]}); return
                if path=='/api/posts' and method=='POST':
                    body=str(data.get('body','')).strip()[:500]; media=clean_upload_url(data.get('media_url',''))
                    if not body and not media: self.send_json({'error':'Add text or an image.'},400); return
                    cur=c.execute('INSERT INTO posts(user_id,body,media_url,created_at) VALUES(?,?,?,?)',(uid,body,media,now())); self.send_json({'ok':True,'id':cur.lastrowid},201); return
                m=re.match(r'^/api/posts/(\d+)/react$',path)
                if m and method=='POST':
                    pid=int(m.group(1)); post=c.execute('SELECT id FROM posts WHERE id=?',(pid,)).fetchone()
                    if not post: self.send_json({'error':'Post not found.'},404); return
                    exists=c.execute('SELECT 1 FROM reactions WHERE post_id=? AND user_id=?',(pid,uid)).fetchone()
                    if exists: c.execute('DELETE FROM reactions WHERE post_id=? AND user_id=?',(pid,uid))
                    else: c.execute('INSERT INTO reactions(post_id,user_id,reaction,created_at) VALUES(?,?,?,?)',(pid,uid,'fire',now()))
                    n=c.execute('SELECT COUNT(*) n FROM reactions WHERE post_id=?',(pid,)).fetchone()['n']; self.send_json({'reacted':not bool(exists),'count':n}); return
                if path=='/api/messages' and method=='GET':
                    other=int(qs.get('user_id',['0'])[0]);
                    lo,hi=sorted((uid,other))
                    if not c.execute('SELECT 1 FROM friends WHERE user_a=? AND user_b=?',(lo,hi)).fetchone(): self.send_json({'error':'You can message friends only.'},403); return
                    rows=c.execute('''SELECT m.*,s.username sender_username,s.display_name sender_name FROM direct_messages m JOIN users s ON s.id=m.sender_id
                      WHERE (m.sender_id=? AND m.receiver_id=?) OR (m.sender_id=? AND m.receiver_id=?) ORDER BY m.id DESC LIMIT 100''',(uid,other,other,uid)).fetchall()
                    c.execute('UPDATE direct_messages SET read_at=? WHERE sender_id=? AND receiver_id=? AND read_at=""',(now(),other,uid))
                    self.send_json({'messages':[dict(r) for r in reversed(rows)]}); return
                if path=='/api/messages' and method=='POST':
                    other=int(data.get('user_id',0)); body=str(data.get('body','')).strip()[:1000]; media=clean_upload_url(data.get('media_url',''))
                    lo,hi=sorted((uid,other))
                    if not c.execute('SELECT 1 FROM friends WHERE user_a=? AND user_b=?',(lo,hi)).fetchone(): self.send_json({'error':'You can message friends only.'},403); return
                    if not body and not media: self.send_json({'error':'Write a message or attach a photo.'},400); return
                    c.execute('INSERT INTO direct_messages(sender_id,receiver_id,body,media_url,created_at) VALUES(?,?,?,?,?)',(uid,other,body,media,now())); self.send_json({'ok':True},201); return
                if path=='/api/squads' and method=='GET':
                    rows=c.execute('''SELECT s.*,(SELECT COUNT(*) FROM squad_members sm WHERE sm.squad_id=s.id) member_count FROM squads s JOIN squad_members sm ON sm.squad_id=s.id WHERE sm.user_id=? ORDER BY s.created_at DESC''',(uid,)).fetchall(); self.send_json({'squads':[dict(r) for r in rows]}); return
                if path=='/api/squads' and method=='POST':
                    name=str(data.get('name','')).strip()[:50]; desc=str(data.get('description','')).strip()[:200]
                    if not name: self.send_json({'error':'Give your squad a name.'},400); return
                    code=secrets.token_urlsafe(5).replace('-','').replace('_','').upper()[:8]
                    cur=c.execute('INSERT INTO squads(owner_id,name,description,invite_code,created_at) VALUES(?,?,?,?,?)',(uid,name,desc,code,now())); sid=cur.lastrowid
                    c.execute('INSERT INTO squad_members(squad_id,user_id,joined_at) VALUES(?,?,?)',(sid,uid,now())); self.send_json({'ok':True,'id':sid,'invite_code':code},201); return
                if path=='/api/squads/join' and method=='POST':
                    code=str(data.get('invite_code','')).upper().strip(); sq=c.execute('SELECT * FROM squads WHERE invite_code=?',(code,)).fetchone()
                    if not sq: self.send_json({'error':'Squad code not found.'},404); return
                    c.execute('INSERT OR IGNORE INTO squad_members(squad_id,user_id,joined_at) VALUES(?,?,?)',(sq['id'],uid,now())); self.send_json({'ok':True}); return
                m=re.match(r'^/api/squads/(\d+)/messages$',path)
                if m:
                    sid=int(m.group(1)); member=c.execute('SELECT 1 FROM squad_members WHERE squad_id=? AND user_id=?',(sid,uid)).fetchone()
                    if not member: self.send_json({'error':'Join this squad first.'},403); return
                    if method=='GET':
                        rows=c.execute('SELECT m.*,u.username,u.display_name,u.avatar_url FROM squad_messages m JOIN users u ON u.id=m.user_id WHERE m.squad_id=? ORDER BY m.id DESC LIMIT 100',(sid,)).fetchall(); self.send_json({'messages':[dict(r) for r in reversed(rows)]}); return
                    if method=='POST':
                        body=str(data.get('body','')).strip()[:500]
                        if not body: self.send_json({'error':'Write a message first.'},400); return
                        c.execute('INSERT INTO squad_messages(squad_id,user_id,body,created_at) VALUES(?,?,?,?)',(sid,uid,body,now())); self.send_json({'ok':True},201); return
                if path=='/api/stats' and method=='GET':
                    rows=c.execute('SELECT * FROM activities WHERE user_id=? ORDER BY created_at DESC',(uid,)).fetchall()
                    total={k:0 for k in ('distance_km','steps','minutes','reps','volume_kg','sessions')}; by_sport={}; daily={}
                    for r in rows:
                        if r['metric']!='minutes': total[r['metric']]=total.get(r['metric'],0)+r['value']
                        total['minutes']+=r['value'] if r['metric']=='minutes' else (r['duration_min'] or 0)
                        by_sport[r['sport']]=by_sport.get(r['sport'],0)+1
                        day=r['created_at'][:10]; daily[day]=daily.get(day,0)+(r['duration_min'] or (r['value'] if r['metric']=='minutes' else 0))
                    total['sessions']=len(rows)
                    week=[]
                    today=datetime.now(timezone.utc).date()
                    for i in range(6,-1,-1):
                        d=(today-timedelta(days=i)).isoformat(); week.append({'day':d,'minutes':round(daily.get(d,0),1)})
                    days=set(daily.keys()); streak=0
                    for i in range(0,366):
                        d=(today-timedelta(days=i)).isoformat()
                        if d in days: streak+=1
                        else: break
                    records=c.execute('SELECT sport,metric,MAX(value) best,title,created_at FROM activities WHERE user_id=? GROUP BY sport,metric ORDER BY sport,metric',(uid,)).fetchall()
                    challenge_count=c.execute('SELECT COUNT(*) n FROM challenge_members WHERE user_id=?',(uid,)).fetchone()['n']
                    distinct_sports=len(by_sport)
                    xp=int(len(rows)*30 + total.get('minutes',0) + total.get('distance_km',0)*3 + total.get('reps',0)*0.1 + total.get('volume_kg',0)*0.005)
                    level=max(1,xp//500+1)
                    badges=[
                      {'id':'first-session','name':'First session','description':'Logged your first activity','icon':'✳','earned':len(rows)>=1},
                      {'id':'on-the-board','name':'On the board','description':'Joined your first competition','icon':'♜','earned':challenge_count>=1},
                      {'id':'multi-sport','name':'Multi-sport','description':'Logged three different sports','icon':'◈','earned':distinct_sports>=3},
                      {'id':'ten-sessions','name':'Ten deep','description':'Logged 10 activities','icon':'10','earned':len(rows)>=10},
                      {'id':'seven-day-streak','name':'One-week streak','description':'Stayed active for seven days in a row','icon':'🔥','earned':streak>=7},
                      {'id':'century-club','name':'Century club','description':'Logged 100 km of distance','icon':'100','earned':total.get('distance_km',0)>=100},
                      {'id':'rep-machine','name':'Rep machine','description':'Logged 1,000 reps','icon':'↗','earned':total.get('reps',0)>=1000}
                    ]
                    self.send_json({'totals':{k:round(v,2) for k,v in total.items()},'by_sport':by_sport,'week':week,'streak':streak,'activity_count':len(rows),'records':[dict(r) for r in records],'xp':xp,'level':level,'level_progress':xp%500,'next_level_xp':500,'badges':badges}); return
                if path=='/api/notifications' and method=='GET':
                    requests=c.execute('SELECT fr.id,fr.created_at,u.display_name,u.username FROM friend_requests fr JOIN users u ON u.id=fr.sender_id WHERE fr.receiver_id=? AND fr.status="pending" ORDER BY fr.id DESC',(uid,)).fetchall()
                    unread=c.execute('SELECT COUNT(*) n FROM direct_messages WHERE receiver_id=? AND read_at=""',(uid,)).fetchone()['n']
                    self.send_json({'friend_requests':[dict(r) for r in requests],'unread_messages':unread}); return
                if path=='/api/report' and method=='POST':
                    t=str(data.get('target_type','')); tid=int(data.get('target_id',0)); reason=str(data.get('reason','')).strip()[:250]
                    if t not in ('user','post','message') or tid<=0 or not reason: self.send_json({'error':'Invalid report.'},400); return
                    c.execute('INSERT INTO reports(reporter_id,target_type,target_id,reason,created_at) VALUES(?,?,?,?,?)',(uid,t,tid,reason,now())); self.send_json({'ok':True},201); return
                if path=='/api/block' and method=='POST':
                    other=int(data.get('user_id',0));
                    if other==uid: self.send_json({'error':'Invalid user.'},400); return
                    c.execute('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?)',(uid,other,now())); lo,hi=sorted((uid,other)); c.execute('DELETE FROM friends WHERE user_a=? AND user_b=?',(lo,hi)); c.execute('DELETE FROM friend_requests WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?)',(uid,other,other,uid)); self.send_json({'ok':True}); return
                self.send_json({'error':'Not found.'},404)
        except sqlite3.IntegrityError as e: self.send_json({'error':'That action could not be saved.'},409)
        except ValueError as e:
            if is_unique_error(e): self.send_json({'error':'That action could not be saved.'},409)
            else: self.send_json({'error':str(e)},400)
        except Exception as e:
            print('RIVL error:',repr(e)); self.send_json({'error':'Something went wrong. Please try again.'},500)

    def save_upload(self,c,data):
        raw=str(data.get('data_url',''))
        if not raw.startswith('data:image/'): raise ValueError('Only image uploads are supported.')
        try:
            header,b64=raw.split(',',1); mime=header[5:].split(';')[0]
            if mime not in ('image/jpeg','image/png','image/webp'): raise ValueError('Use a JPG, PNG or WebP image.')
            blob=base64.b64decode(b64,validate=True)
        except Exception: raise ValueError('That image could not be read.')
        if len(blob)>MAX_UPLOAD: raise ValueError('Images must be 2 MB or smaller.')
        sig={'image/jpeg':blob.startswith(b'\xff\xd8\xff'),'image/png':blob.startswith(b'\x89PNG\r\n\x1a\n'),'image/webp':blob.startswith(b'RIFF') and blob[8:12]==b'WEBP'}
        if not sig.get(mime): raise ValueError('The image file type does not match its contents.')
        ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[mime]
        name=secrets.token_hex(16)+'.'+ext
        c.execute('INSERT INTO uploads(name,content_type,data,created_at) VALUES(?,?,?,?)',(name,mime,blob,now()))
        return '/uploads/'+name
    def serve_upload(self,path):
        name=Path(path).name
        if not re.fullmatch(r'[a-f0-9]{32}\.(jpg|png|webp)',name): self.send_error(404); return
        with db() as c:
            row=c.execute('SELECT content_type,data FROM uploads WHERE name=?',(name,)).fetchone()
        if not row: self.send_error(404); return
        raw=bytes(row['data']); self.send_response(200); self.send_header('Content-Type',row['content_type']); self.send_header('Content-Length',str(len(raw))); self.send_header('Cache-Control','public,max-age=31536000,immutable'); self.send_header('X-Content-Type-Options','nosniff'); self.end_headers(); self.wfile.write(raw)
    def serve_static(self,path):
        if path=='/': path='/index.html'
        if path=='/privacy': path='/privacy.html'
        file=(WEB/path.lstrip('/')).resolve()
        if not str(file).startswith(str(WEB.resolve())) or not file.is_file(): self.send_error(404); return
        raw=file.read_bytes(); ctype=mimetypes.guess_type(str(file))[0] or 'application/octet-stream'
        if file.suffix=='.webmanifest': ctype='application/manifest+json'
        self.send_response(200); self.send_header('Content-Type',ctype); self.send_header('Content-Length',str(len(raw))); self.send_header('X-Content-Type-Options','nosniff')
        if file.name=='sw.js': self.send_header('Service-Worker-Allowed','/')
        self.end_headers(); self.wfile.write(raw)

def main():
    init_db()
    srv=ThreadingHTTPServer(('0.0.0.0',PORT),Handler)
    print(f"RIVL running on http://0.0.0.0:{PORT} (database: {'Turso remote' if USE_TURSO else DB_PATH})")
    try: srv.serve_forever()
    except KeyboardInterrupt: pass
    finally: srv.server_close()
if __name__=='__main__': main()
