import os, secrets, hashlib
from datetime import datetime, timedelta, timezone
from fastapi import FastAPI, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, String, ForeignKey, select, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError

class Base(DeclarativeBase): pass
class Tenant(Base):
    __tablename__='tenants'
    id: Mapped[int]=mapped_column(primary_key=True)
    name: Mapped[str]=mapped_column(String(150))
    active: Mapped[bool]=mapped_column(default=True)
class User(Base):
    __tablename__='users'
    id: Mapped[int]=mapped_column(primary_key=True)
    tenant_id: Mapped[int]=mapped_column(ForeignKey('tenants.id'))
    email: Mapped[str]=mapped_column(String(254),unique=True)
    password_hash: Mapped[str]=mapped_column(String(512))
    role: Mapped[str]=mapped_column(String(32))
class LoginSession(Base):
    __tablename__='sessions'
    token_hash: Mapped[str]=mapped_column(String(64),primary_key=True)
    user_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    expires: Mapped[str]=mapped_column(String(40))
class Room(Base):
    __tablename__='rooms'
    __table_args__=(UniqueConstraint('tenant_id','name'),)
    id: Mapped[int]=mapped_column(primary_key=True)
    tenant_id: Mapped[int]=mapped_column(ForeignKey('tenants.id'))
    name: Mapped[str]=mapped_column(String(100))

class Credentials(BaseModel):
    email:str=Field(max_length=254)
    password:str=Field(max_length=256)
class RoomInput(BaseModel):
    name:str=Field(min_length=1,max_length=100)
ph=PasswordHasher()
dummy=ph.hash(secrets.token_hex(32))
def digest(token): return hashlib.sha256(token.encode()).hexdigest()
def now(): return datetime.now(timezone.utc)
def create_app(url=None, secure=True):
    url=url or os.environ.get('DATABASE_URL')
    if not url: raise RuntimeError('DATABASE_URL required')
    engine=create_engine(url, connect_args={'check_same_thread':False} if url.startswith('sqlite') else {})
    app=FastAPI(title='Kopa Foundation',version='0.1.0')
    app.state.engine=engine
    def db():
        with Session(engine) as s: yield s
    def current(request:Request,s:Session=Depends(db)):
        token=request.cookies.get('kopa_session')
        record=s.get(LoginSession,digest(token)) if token else None
        if not record or record.expires<=now().isoformat(): raise HTTPException(401,'Authentication required')
        u=s.get(User,record.user_id)
        if not u or not s.get(Tenant,u.tenant_id).active: raise HTTPException(403,'Account unavailable')
        return u
    @app.middleware('http')
    async def csrf(request,call_next):
        if request.method not in ('GET','HEAD','OPTIONS') and request.headers.get('origin') not in (None,os.environ.get('APP_ORIGIN','http://localhost:5173')):
            return Response(status_code=403)
        return await call_next(request)
    @app.get('/api/health')
    def health(): return {'status':'ok','scope':'foundation-preview'}
    @app.post('/api/login')
    def login(data:Credentials,response:Response,s:Session=Depends(db)):
        u=s.scalar(select(User).where(User.email==data.email.strip().lower()))
        try: valid=ph.verify(u.password_hash if u else dummy,data.password)
        except VerificationError: valid=False
        if not valid or not u or not s.get(Tenant,u.tenant_id).active: raise HTTPException(401,'Invalid credentials')
        token=secrets.token_urlsafe(32)
        s.add(LoginSession(token_hash=digest(token),user_id=u.id,expires=(now()+timedelta(hours=8)).isoformat()));s.commit()
        response.set_cookie('kopa_session',token,httponly=True,secure=secure,samesite='strict',max_age=28800)
        return {'role':u.role}
    @app.post('/api/logout')
    def logout(request:Request,response:Response,s:Session=Depends(db)):
        token=request.cookies.get('kopa_session'); record=s.get(LoginSession,digest(token)) if token else None
        if record: s.delete(record);s.commit()
        response.delete_cookie('kopa_session',secure=secure,httponly=True,samesite='strict');return {'ok':True}
    @app.get('/api/me')
    def me(u:User=Depends(current),s:Session=Depends(db)):
        return {'email':u.email,'role':u.role,'clinic':s.get(Tenant,u.tenant_id).name}
    @app.get('/api/rooms')
    def rooms(u:User=Depends(current),s:Session=Depends(db)):
        return [{'id':r.id,'name':r.name} for r in s.scalars(select(Room).where(Room.tenant_id==u.tenant_id).order_by(Room.id))]
    @app.post('/api/rooms',status_code=201)
    def add_room(data:RoomInput,u:User=Depends(current),s:Session=Depends(db)):
        if u.role!='owner': raise HTTPException(403,'Owner required')
        name=data.name.strip()
        if not name: raise HTTPException(422,'Name required')
        from sqlalchemy.exc import IntegrityError
        r=Room(tenant_id=u.tenant_id,name=name);s.add(r)
        try:s.commit()
        except IntegrityError:s.rollback();raise HTTPException(409,'Room already exists')
        return {'id':r.id,'name':r.name}
    from app.operations import install
    install(app,db,current)
    return app
