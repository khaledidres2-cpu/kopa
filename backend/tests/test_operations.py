from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from app.main import create_app,Base,Tenant,User,Room,ph

def test_operations(tmp_path):
    app=create_app(f'sqlite:///{tmp_path}/ops.db',secure=False);Base.metadata.create_all(app.state.engine)
    with Session(app.state.engine) as s:
        for i in (1,2):
            s.add(Tenant(id=i,name=str(i)));s.flush();s.add(Room(id=i,tenant_id=i,name='Room'))
            for j,role in enumerate(('owner','doctor','reception')):s.add(User(id=i*10+j,tenant_id=i,email=f'{role}{i}@test.invalid',password_hash=ph.hash('pass'),role=role))
        s.commit()
    with TestClient(app) as c:
        def login(role,i=1):
            c.post('/api/logout');assert c.post('/api/login',json={'email':f'{role}{i}@test.invalid','password':'pass'}).status_code==200
        login('owner');p=c.post('/api/patients',json={'name':'Fake patient','phone':'000'});assert p.status_code==201
        pid=p.json()['id'];assert c.post('/api/patients',json={'name':'Fake patient','phone':'000'}).status_code==409
        booking={'patient_id':pid,'room_id':1,'doctor_id':11,'start':'2027-01-01T09:00:00+02:00','end':'2027-01-01T10:00:00+02:00'}
        a=c.post('/api/appointments',json=booking);assert a.status_code==201;aid=a.json()['id'];assert c.post('/api/appointments',json=booking).status_code==409
        login('owner',2);assert c.get('/api/patients').json()==[];assert c.get('/api/appointments').json()==[];assert c.post('/api/appointments',json=booking).status_code==404;assert c.post(f'/api/appointments/{aid}/status',json={'status':'waiting'}).status_code==404
        login('reception');path=f'/api/appointments/{aid}/status'
        for state in ('waiting','called','with_doctor'):assert c.post(path,json={'status':state}).status_code==200
        assert c.post(path,json={'status':'reception'}).status_code==403
        login('doctor');assert len(c.get('/api/patients').json())==1;assert c.post(path,json={'status':'reception'}).status_code==200
        login('reception');assert c.post(path,json={'status':'completed'}).status_code==200;assert c.get('/api/audit').status_code==403
        login('owner');assert len(c.get('/api/audit').json())==7
