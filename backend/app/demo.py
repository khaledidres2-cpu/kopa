import os
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.main import Base,Tenant,User,Room,ph,create_app
if os.environ.get('KOPA_DEMO')!='1': raise RuntimeError('Demo mode only')
url=os.environ['DATABASE_URL']
if not url.startswith('sqlite'): raise RuntimeError('Demo requires SQLite')
app=create_app(url,secure=os.getenv("KOPA_SECURE_COOKIE")=="1")
Base.metadata.create_all(app.state.engine)
with Session(app.state.engine) as s:
    if not s.scalar(select(Tenant)):
        for name,email in [('Kopa','owner@kopa.test'),('Other Demo','owner@other.test')]:
            t=Tenant(name=name);s.add(t);s.flush();s.add(User(tenant_id=t.id,email=email,password_hash=ph.hash('DemoOnly123!'),role='owner'))
            for i in range(1,4):
                s.add(Room(tenant_id=t.id,name=f'غرفة {i}'))
                s.add(User(tenant_id=t.id,email=f'doctor{i}@{email.split("@")[1]}',password_hash=ph.hash('DemoOnly123!'),role='doctor'))
        s.commit()
