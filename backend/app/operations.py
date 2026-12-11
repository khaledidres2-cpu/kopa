from datetime import datetime, timezone
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field, AwareDatetime
from sqlalchemy import String, ForeignKey, select, DateTime, Text, Integer, update
from sqlalchemy.orm import Mapped, mapped_column, Session
from app.main import Base, Tenant, User, Room

class Patient(Base):
    __tablename__='patients'
    id: Mapped[int]=mapped_column(primary_key=True)
    tenant_id: Mapped[int]=mapped_column(ForeignKey('tenants.id'),index=True)
    name: Mapped[str]=mapped_column(String(180))
    phone: Mapped[str]=mapped_column(String(40))
class Appointment(Base):
    __tablename__='appointments'
    id: Mapped[int]=mapped_column(primary_key=True)
    tenant_id: Mapped[int]=mapped_column(ForeignKey('tenants.id'),index=True)
    patient_id: Mapped[int]=mapped_column(ForeignKey('patients.id'))
    room_id: Mapped[int]=mapped_column(ForeignKey('rooms.id'))
    doctor_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    start: Mapped[datetime]=mapped_column(DateTime(timezone=True))
    end: Mapped[datetime]=mapped_column(DateTime(timezone=True))
    status: Mapped[str]=mapped_column(String(30),default='booked')
class Audit(Base):
    __tablename__='audit_logs'
    id: Mapped[int]=mapped_column(primary_key=True)
    tenant_id: Mapped[int]=mapped_column(ForeignKey('tenants.id'),index=True)
    user_id: Mapped[int]=mapped_column(ForeignKey('users.id'))
    action: Mapped[str]=mapped_column(String(60))
    record_id: Mapped[int]=mapped_column(Integer)
    at: Mapped[datetime]=mapped_column(DateTime(timezone=True),default=lambda:datetime.now(timezone.utc))
class PatientInput(BaseModel):
    name:str=Field(min_length=1,max_length=180)
    phone:str=Field(default='',max_length=40)
class AppointmentInput(BaseModel):
    patient_id:int
    room_id:int
    doctor_id:int
    start:AwareDatetime
    end:AwareDatetime
class StatusInput(BaseModel):
    status:str

def install(app,db,current):
    def allow(u,*roles):
        if u.role not in roles: raise HTTPException(403,'Permission denied')
    def lock(s,u):
        # Serialize scheduling writes per clinic, including SQLite preview.
        s.execute(update(Tenant).where(Tenant.id==u.tenant_id).values(active=Tenant.active))
    def scoped(s,model,id,u):
        obj=s.scalar(select(model).where(model.id==id,model.tenant_id==u.tenant_id))
        if not obj: raise HTTPException(404,'Record not found')
        return obj
    def audit(s,u,action,id): s.add(Audit(tenant_id=u.tenant_id,user_id=u.id,action=action,record_id=id))
    def pview(p): return {'id':p.id,'name':p.name,'phone':p.phone}
    def aview(a):
        result={k:getattr(a,k) for k in ('id','patient_id','room_id','doctor_id','status')}
        for k in ('start','end'):
            v=getattr(a,k);result[k]=(v if v.tzinfo else v.replace(tzinfo=timezone.utc)).isoformat()
        return result
    @app.get('/api/patients')
    def patients(u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner','reception','doctor'); q=select(Patient).where(Patient.tenant_id==u.tenant_id)
        if u.role=='doctor': q=q.where(Patient.id.in_(select(Appointment.patient_id).where(Appointment.tenant_id==u.tenant_id,Appointment.doctor_id==u.id)))
        return [pview(p) for p in s.scalars(q.order_by(Patient.id.desc()).limit(500))]
    @app.post('/api/patients',status_code=201)
    def add_patient(data:PatientInput,u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner','reception'); lock(s,u); name=' '.join(data.name.split()); phone=data.phone.strip()
        if not name: raise HTTPException(422,'Name required')
        if s.scalar(select(Patient).where(Patient.tenant_id==u.tenant_id,Patient.name==name,Patient.phone==phone)): raise HTTPException(409,'Possible duplicate')
        p=Patient(tenant_id=u.tenant_id,name=name,phone=phone);s.add(p);s.flush();audit(s,u,'patient.create',p.id);s.commit();return pview(p)
    @app.get('/api/doctors')
    def doctors(u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner','reception','doctor'); return [{'id':x.id,'email':x.email} for x in s.scalars(select(User).where(User.tenant_id==u.tenant_id,User.role=='doctor'))]
    @app.get('/api/appointments')
    def appointments(u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner','reception','doctor');q=select(Appointment).where(Appointment.tenant_id==u.tenant_id)
        if u.role=='doctor':q=q.where(Appointment.doctor_id==u.id)
        return [aview(a) for a in s.scalars(q.order_by(Appointment.start).limit(500))]
    @app.post('/api/appointments',status_code=201)
    def book(data:AppointmentInput,u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner','reception');lock(s,u)
        scoped(s,Patient,data.patient_id,u);scoped(s,Room,data.room_id,u);doctor=scoped(s,User,data.doctor_id,u)
        if doctor.role!='doctor' or data.end<=data.start: raise HTTPException(422,'Invalid appointment')
        start=data.start.astimezone(timezone.utc);end=data.end.astimezone(timezone.utc)
        if s.scalar(select(Appointment).where(Appointment.tenant_id==u.tenant_id,Appointment.status.not_in(['cancelled','no_show']),Appointment.start<end,Appointment.end>start,(Appointment.room_id==data.room_id)|(Appointment.doctor_id==data.doctor_id)|(Appointment.patient_id==data.patient_id))): raise HTTPException(409,'Appointment conflict')
        a=Appointment(tenant_id=u.tenant_id,patient_id=data.patient_id,room_id=data.room_id,doctor_id=data.doctor_id,start=start,end=end,status='booked');s.add(a);s.flush();audit(s,u,'appointment.create',a.id);s.commit();return aview(a)
    @app.post('/api/appointments/{id}/status')
    def status(id:int,data:StatusInput,u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner','reception','doctor');lock(s,u);a=scoped(s,Appointment,id,u)
        if u.role=='doctor' and a.doctor_id!=u.id: raise HTTPException(404,'Record not found')
        transitions={'booked':{'waiting','cancelled','no_show'},'waiting':{'called','cancelled','no_show'},'called':{'with_doctor','waiting'},'with_doctor':{'reception'},'reception':{'completed'}}
        if data.status not in transitions.get(a.status,set()):raise HTTPException(409,'Invalid transition')
        if (data.status=='reception' and u.role!='doctor') or (u.role=='doctor' and data.status not in ('with_doctor','reception')):raise HTTPException(403,'Permission denied')
        if data.status in ('called','with_doctor') and s.scalar(select(Appointment).where(Appointment.tenant_id==u.tenant_id,Appointment.id!=a.id,Appointment.status.in_(['called','with_doctor']),(Appointment.room_id==a.room_id)|(Appointment.doctor_id==a.doctor_id))):raise HTTPException(409,'Room or doctor occupied')
        a.status=data.status;audit(s,u,'appointment.'+a.status,a.id);s.commit();return aview(a)
    @app.get('/api/audit')
    def logs(u:User=Depends(current),s:Session=Depends(db)):
        allow(u,'owner');return [{'id':a.id,'action':a.action,'record_id':a.record_id,'user_id':a.user_id,'at':a.at} for a in s.scalars(select(Audit).where(Audit.tenant_id==u.tenant_id).order_by(Audit.id.desc()).limit(200))]
