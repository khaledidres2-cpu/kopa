from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from app.main import create_app,Base,Tenant,User,Room,ph

def test_foundation(tmp_path):
    app=create_app(f'sqlite:///{tmp_path}/test.db',secure=False);Base.metadata.create_all(app.state.engine)
    with Session(app.state.engine) as s:
        for i in (1,2):
            s.add(Tenant(id=i,name=f'Clinic {i}'));s.flush()
            s.add(User(tenant_id=i,email=f'owner{i}@test.invalid',password_hash=ph.hash('test-pass'),role='owner'))
            s.add(Room(tenant_id=i,name=f'Room {i}'))
        s.add(User(tenant_id=1,email='doctor@test.invalid',password_hash=ph.hash('test-pass'),role='doctor'));s.commit()
    with TestClient(app) as c:
        assert c.get('/api/rooms').status_code==401
        assert c.post('/api/login',json={'email':'owner1@test.invalid','password':'wrong'}).status_code==401
        assert c.post('/api/login',json={'email':'owner1@test.invalid','password':'test-pass'}).status_code==200
        assert [r['name'] for r in c.get('/api/rooms').json()]==['Room 1']
        assert c.post('/api/rooms',json={'name':'Fourth'}).status_code==201
        assert c.post('/api/rooms',json={'name':'Fourth'}).status_code==409
        assert c.post('/api/rooms',headers={'origin':'https://evil.invalid'},json={'name':'Bad'}).status_code==403
        c.post('/api/logout');assert c.get('/api/me').status_code==401
        c.post('/api/login',json={'email':'owner2@test.invalid','password':'test-pass'});assert [r['name'] for r in c.get('/api/rooms').json()]==['Room 2']
        c.post('/api/logout');c.post('/api/login',json={'email':'doctor@test.invalid','password':'test-pass'});assert c.post('/api/rooms',json={'name':'Denied'}).status_code==403
