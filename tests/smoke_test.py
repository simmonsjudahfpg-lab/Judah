"""End-to-end smoke test; runs the RIVL server on a temporary database."""
import json, os, socket, subprocess, tempfile, time, urllib.request, urllib.error, pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parents[1]

def free_port():
    s=socket.socket(); s.bind(('127.0.0.1',0)); p=s.getsockname()[1]; s.close(); return p

def request(base, path, method='GET', data=None, token=None):
    headers={'Content-Type':'application/json'}
    if token: headers['Authorization']='Bearer '+token
    req=urllib.request.Request(base+path, data=None if data is None else json.dumps(data).encode(), headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=5) as res:
        raw=res.read(); return json.loads(raw) if raw else {}

with tempfile.TemporaryDirectory(prefix='rivl-test-') as td:
    port=free_port(); base=f'http://127.0.0.1:{port}'
    env=os.environ.copy()
    for key in ('TURSO_DATABASE_URL','TURSO_AUTH_TOKEN','RENDER'): env.pop(key,None)
    env.update({'PORT':str(port),'RIVL_DATA_DIR':td,'RIVL_DEMO':'0'})
    proc=subprocess.Popen([sys.executable,str(ROOT/'server.py')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                if request(base,'/api/health')['ok']: break
            except Exception: time.sleep(.1)
        # Public app shell, privacy page and cross-origin native API preflight are served.
        with urllib.request.urlopen(base+'/', timeout=5) as page:
            assert page.status==200 and b'RIVL' in page.read(), 'app shell did not load'
        with urllib.request.urlopen(base+'/runtime-config.js', timeout=5) as config:
            assert config.status==200 and b'RIVL_CONFIG' in config.read(), 'runtime configuration did not load'
        with urllib.request.urlopen(base+'/privacy', timeout=5) as privacy:
            assert privacy.status==200 and b'Privacy Policy' in privacy.read(), 'privacy page did not load'
        preflight=urllib.request.Request(base+'/api/activity-imports', headers={'Origin':'capacitor://localhost','Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}, method='OPTIONS')
        with urllib.request.urlopen(preflight, timeout=5) as cors:
            assert cors.status==204 and cors.headers.get('Access-Control-Allow-Origin')=='*', 'native API CORS preflight failed'
        one=request(base,'/api/register','POST',{'email':'one@example.test','username':'athleteone','display_name':'Athlete One','password':'strong-pass-123'})
        try:
            request(base,'/api/register','POST',{'email':'one@example.test','username':'athleteuno','display_name':'Duplicate','password':'strong-pass-789'})
            raise AssertionError('duplicate email registration was not rejected')
        except urllib.error.HTTPError as e:
            assert e.code==409, f'duplicate registration should be 409, got {e.code}'
        two=request(base,'/api/register','POST',{'email':'two@example.test','username':'athletetwo','display_name':'Athlete Two','password':'strong-pass-456'})
        t1,t2=one['token'],two['token']
        request(base,'/api/friend-requests','POST',{'user_id':two['user']['id']},t1)
        pending=request(base,'/api/friend-requests',token=t2)['incoming']
        assert pending, 'friend request was not created'
        request(base,f"/api/friend-requests/{pending[0]['id']}/accept",'POST',{},t2)
        ch=request(base,'/api/challenges','POST',{'title':'Mixed sports test','sport':'any','mode':'allrounder','weights':{'distance_km':10,'minutes':1,'reps':.2},'starts_at':'2026-12-01T00:00:00+00:00','ends_at':'2027-01-01T00:00:00+00:00','visibility':'public'},t1)['challenge']
        activity=request(base,'/api/activities','POST',{'sport':'running','metric':'distance_km','value':3,'title':'Test run','duration_min':20},t1)
        assert activity['challenge_points'][0]['points']==50, 'automatic multi-metric challenge points failed'
        # Health imports are authenticated, attributed to a source and idempotent.
        imported_record={'source_id':'healthkit:workout-001','sport':'running','metric':'distance_km','value':2.5,'title':'Imported run','duration_min':14,'started_at':'2026-12-24T08:00:00Z'}
        imported=request(base,'/api/activity-imports','POST',{'source':'healthkit','activities':[imported_record]},t1)
        assert imported['imported']==1 and imported['duplicates']==0, f'health import failed: {imported}'
        repeated=request(base,'/api/activity-imports','POST',{'source':'healthkit','activities':[imported_record]},t1)
        assert repeated['imported']==0 and repeated['duplicates']==1, f'health import was not deduplicated: {repeated}'
        revised_record={**imported_record,'value':3.0}
        revised=request(base,'/api/activity-imports','POST',{'source':'healthkit','activities':[revised_record]},t1)
        assert revised['updated']==1 and revised['imported']==0, f'updated health totals were not refreshed: {revised}'
        revised_repeat=request(base,'/api/activity-imports','POST',{'source':'healthkit','activities':[revised_record]},t1)
        assert revised_repeat['duplicates']==1 and revised_repeat['updated']==0, f'revised health total was not idempotent: {revised_repeat}'
        imported_rows=request(base,'/api/activities',token=t1)['activities']
        assert any(a.get('source')=='healthkit' and a.get('source_id')=='healthkit:workout-001' for a in imported_rows), 'import provenance missing'
        board=request(base,f"/api/challenges/{ch['id']}/leaderboard",token=t1)['leaderboard']
        assert board[0]['score']==94, 'leaderboard should reflect the latest imported activity total without double-counting' 
        request(base,f"/api/challenges/{ch['id']}/messages",'POST',{'body':'Challenge chat test'},t1)
        assert request(base,f"/api/challenges/{ch['id']}/messages",token=t1)['messages'], 'challenge chat failed'
        request(base,'/api/posts','POST',{'body':'Hello feed'},t1)
        assert request(base,'/api/feed',token=t2)['posts'], 'friend feed did not show post'
        # Tiny valid PNG exercises actual image storage and serving.
        import base64
        png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/3Z8AAAAASUVORK5CYII='
        upload=request(base,'/api/upload','POST',{'data_url':'data:image/png;base64,'+png},t1)['url']
        with urllib.request.urlopen(base+upload, timeout=5) as img:
            assert img.status==200 and img.headers.get_content_type()=='image/png'
            assert img.read()==base64.b64decode(png), 'blob upload did not round-trip byte-for-byte'
        # Images over the 2 MB cap are rejected (app resizes before upload).
        oversized=base64.b64encode(b'\xff\xd8\xff'+bytes(2*1024*1024)).decode()
        try:
            request(base,'/api/upload','POST',{'data_url':'data:image/jpeg;base64,'+oversized},t1)
            raise AssertionError('oversized upload was not rejected')
        except urllib.error.HTTPError as e:
            assert e.code==400 and b'2 MB' in e.read(), 'oversized upload should be rejected with the 2 MB message'
        saved=request(base,'/api/me','PUT',{'display_name':'Athlete One','bio':'Image test','avatar_url':upload},t1)
        me=request(base,'/api/me',token=t1)
        assert me['user']['avatar_url']==upload, f'profile image was not saved: put={saved} me={me}'
        request(base,'/api/messages','POST',{'user_id':two['user']['id'],'body':'Hello','media_url':upload},t1)
        assert request(base,f"/api/messages?user_id={one['user']['id']}",token=t2)['messages'], 'direct message failed'
        squad=request(base,'/api/squads','POST',{'name':'Test crew'},t1)
        request(base,f"/api/squads/{squad['id']}/messages",'POST',{'body':'Squad hello'},t1)
        assert request(base,f"/api/squads/{squad['id']}/messages",token=t1)['messages'], 'squad chat failed'
        stats=request(base,'/api/stats',token=t1)
        assert stats['xp']>0 and stats['records'] and stats['badges'], 'stats, PRs or achievements failed'
        print('RIVL smoke test passed: auth, duplicate rejection, friends, challenge scoring, health import dedupe/update, leaderboard, feed, blob uploads + 2 MB cap, DMs, squads, XP, PRs and badges.')
    finally:
        proc.terminate(); proc.wait(timeout=5)
