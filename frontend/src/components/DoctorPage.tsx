import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { errorMessage, useLang, type TextKey } from '../i18n';
import { addDays, minutesToHHMM, todayIn, zoned } from '../lib/clinicTime';
import type { Appointment, Me, PatientFile, Room } from '../types';
import DentalChart from './chart/DentalChart';
import ConsentsTab from './clinical/ConsentsTab';
import EndoTab from './clinical/EndoTab';
import PerioTab from './clinical/PerioTab';
import { SmartAlerts, type Brief } from './clinical/SmartAlerts';
import TimelineTab from './clinical/TimelineTab';
import LabCenter from './lab/LabCenter';
import { AllergyBanner, AttachmentsTab } from './patient/PatientFilePage';
import PrescriptionsTab from './patient/PrescriptionsTab';
import PlansTab from './plans/PlansTab';
import { AttendanceButton } from './ops/TeamPage';
import { Card, Icon, Kpi, SidePanel, WsHeader, type IconName } from './workspace/Kit';

const POLL_MS = 5000;
type Tool = 'chart' | 'perio' | 'endo' | 'plans' | 'rx' | 'lab' | 'consents' | 'timeline' | 'files' | 'chart_plan';
const TOOLS: [Tool, IconName, TextKey][] = [['chart', 'chart', 'tabChart'], ['perio', 'perio', 'tabPerio'], ['endo', 'endo', 'tabEndo'],
  ['plans', 'plans', 'tabPlans'], ['rx', 'rx', 'tabRx'], ['lab', 'lab', 'tabLab'], ['consents', 'consents', 'tabConsents'],
  ['timeline', 'note', 'csNotes'], ['files', 'files', 'tabAttachments'], ['chart_plan', 'grid', 'csChartPlan']];
type Summary = { visits: Record<string, number>; consents?: unknown[]; followups?: unknown[]; lab_drafts?: unknown[]; plans_waiting?: number };

/** KOPA Clinical Studio: the doctor's single workspace — the patient in the chair with every tool beside it, the day's
 *  line, and what needs attention. Tools open in a side panel, so the session, timer and drafts stay where they are. */
export default function DoctorPage({ me, rooms, onOpenPatient }: { me: Me; rooms: Room[]; onOpenPatient: (id: number, tab?: string) => void }) {
  const { t, lang } = useLang();
  const today = todayIn(me.timezone);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [flags, setFlags] = useState<number[]>([]);
  const [file, setFile] = useState<PatientFile | null>(null);
  const [brief, setBrief] = useState<Brief | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tool, setTool] = useState<Tool | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const room = rooms.find((r) => r.id === me.room_id);
  const medical = me.permissions.includes('patients.medical' as never);

  async function load() {
    try {
      setAppointments(await api<Appointment[]>(`appointments?date_from=${today}&date_to=${addDays(today, 1)}`));
      if (medical) setFlags(await api<number[]>('patients/allergy-flags'));
      setError('');
    } catch (e) { setError(errorMessage(t, e)); }
  }
  useEffect(() => {
    load();
    api<Summary>('workspace').then(setSummary).catch(() => {}); // once on opening, not polled
    const poll = setInterval(load, POLL_MS);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, []);

  const current = appointments.find((a) => a.status === 'with_doctor') ?? appointments.find((a) => a.status === 'called');
  const line = appointments.filter((a) => a.status === 'waiting').sort((x, y) => (x.queue_order ?? 0) - (y.queue_order ?? 0));
  const myLine = line.filter((a) => a.room_id === me.room_id);
  const notArrived = appointments.filter((a) => a.status === 'booked');
  const seen = appointments.filter((a) => a.status === 'reception' || a.status === 'completed');

  const loadPatient = useCallback((id: number) => {
    api<PatientFile>(`patients/${id}`).then(setFile).catch(() => setFile(null));
    api<Brief>(`patients/${id}/brief`).then(setBrief).catch(() => setBrief(null));
  }, []);
  useEffect(() => { // the patient in the chair: loaded once per patient (and after a tool closes), never polled
    if (!current || !medical) { setFile(null); setBrief(null); setTool(null); return; }
    loadPatient(current.patient_id);
  }, [current?.patient_id]);

  async function act(path: string, body: object = {}) {
    setBusy(true); setError('');
    try { await api(path, body); await load(); } catch (e) { setError(errorMessage(t, e)); await load(); } finally { setBusy(false); }
  }
  const setStatus = (a: Appointment, status: string) => act(`appointments/${a.id}/status`, { status });
  const time = (a: Appointment) => minutesToHHMM(zoned(a.start, me.timezone).minutes);
  const elapsed = current?.session_started_at ? Math.floor((now - new Date(current.session_started_at).getTime()) / 1000) : 0;
  const age = file?.birth_date ? Math.floor((Date.now() - new Date(file.birth_date).getTime()) / (365.25 * 86400000)) : null;
  const closeTool = () => { setTool(null); if (current) loadPatient(current.patient_id); };
  const patient = current ? { id: current.patient_id, name: current.patient_name ?? '', phone: file?.phone ?? '' } : null;
  const fmtDay = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SD-u-nu-latn' : 'en-GB', { timeZone: me.timezone, weekday: 'long', day: 'numeric', month: 'long' });
  const tasksCount = (summary?.consents?.length ?? 0) + (summary?.followups?.length ?? 0);
  const progress = brief?.plan_progress;
  const pct = progress && progress.total ? Math.round((100 * progress.done) / progress.total) : null;

  return (
    <div className="studio">
      <WsHeader title={t('csTitle')} sub={`${room ? `${t('myRoom')}: ${room.name} · ` : ''}${me.full_name} · ${fmtDay.format(new Date())}`}><AttendanceButton tz={me.timezone} /></WsHeader>
      {!me.room_id && <p className="warning">{t('noRoomAssigned')}</p>}
      {error && <p role="alert" className="alert">{error}</p>}

      <div className="kw-kpis">
        <Kpi icon="calendar" label={t('csKpiToday')} value={appointments.length} />
        <Kpi icon="clock" label={t('nextInLine')} value={line.length} tone={line.length > 3 ? 'warn' : ''} />
        <Kpi icon="done" label={t('csKpiDone')} value={seen.length} tone="good" />
        <Kpi icon="tasks" label={t('csKpiTasks')} value={summary ? tasksCount : null} tone={tasksCount ? 'warn' : ''} />
        <Kpi icon="lab" label={t('labAlertDrafts')} value={summary?.lab_drafts?.length ?? null} tone={summary?.lab_drafts?.length ? 'warn' : ''} />
        <Kpi icon="plans" label={t('csKpiPlansWaiting')} value={summary?.plans_waiting ?? null} />
      </div>

      <div className="studio-grid">
        <div className="studio-main">
          <section className={`kw-card cs-patient ${current ? `status-${current.status}` : 'empty'}`}>
            {current ? (
              <>
                <div className="cs-patient-head">
                  <span className="queue-no num">{current.queue_number ?? '—'}</span>
                  <div className="grow">
                    <button className="link cs-name" onClick={() => onOpenPatient(current.patient_id)}>{current.patient_name}</button>
                    <div className="muted small">
                      {t('csFileNo')} <span className="num">{String(current.patient_id).padStart(6, '0')}</span>
                      {age !== null && <> · {t('age')} <span className="num">{age}</span></>}
                      {file?.gender && <> · {t(file.gender === 'male' ? 'male' : 'female')}</>}
                    </div>
                  </div>
                  <div className="cs-timer">
                    <Icon name="clock" />
                    {current.status === 'called' ? <span>{t('waitingForPatient')}</span>
                      : <span className="num">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>}
                  </div>
                  <div className="cs-session">
                    {current.status === 'called' && <>
                      <button className="btn primary" disabled={busy} onClick={() => setStatus(current, 'with_doctor')}>{t('act_start_session')}</button>
                      <button className="btn ghost small" disabled={busy} onClick={() => setStatus(current, 'waiting')}>{t('undo_call')}</button>
                    </>}
                    {current.status === 'with_doctor' && (
                      <button className="btn end-session" disabled={busy} onClick={() => setStatus(current, 'reception')}>{t('act_end_session')}</button>
                    )}
                  </div>
                </div>
                {file?.allergies && file.allergies.length > 0 && <AllergyBanner allergies={file.allergies} />}
                <p className="small cs-medical"><strong>{t('medicalSummary')}: </strong>
                  {file?.medical ? (file.medical.conditions.length ? file.medical.conditions.map((c) => t(`cond.${c}` as TextKey)).join('، ') : t('noMedicalNotes')) : '…'}
                  {file?.medical?.medications && <> — {t('medications')}: {file.medical.medications}</>}
                </p>
                {medical && (
                  <div className="cs-tools" role="toolbar" aria-label={t('csTools')}>
                    {TOOLS.map(([k, icon, label]) => (
                      <button key={k} type="button" className="cs-tool" onClick={() => setTool(k)}>
                        <Icon name={icon} size={22} /><span>{t(label)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="doctor-empty">
                <p>{t('roomEmpty')}</p>
                {me.room_id && myLine[0] ? (
                  <button className="btn primary" disabled={busy} onClick={() => act(`rooms/${me.room_id}/call-next`)}>
                    {t('callNextDoctor')} — {t('number')} {myLine[0].queue_number} ({myLine[0].patient_name})
                  </button>
                ) : <p className="muted">{t('noOneWaiting')}</p>}
              </div>
            )}
          </section>

          {current && medical && (
            <>
              <Card icon="alert" title={t('smartTitle')} count={brief?.alerts.filter((a) => a.code !== 'allergy').length}
                empty={brief && !brief.alerts.some((a) => a.code !== 'allergy') ? t('csNoAlerts') : false}>
                {brief && <SmartAlerts alerts={brief.alerts.filter((a) => a.code !== 'allergy')} onOpen={(tab) => setTool(tab as Tool)} />}
              </Card>
              <div className="kw-row">
                <Card icon="plans" title={t('wsNext')} count={brief?.planned_count}
                  empty={brief && !brief.next_items.length ? t('wsNothingPlanned') : false}
                  action={{ label: t('csOpen'), onClick: () => setTool('plans') }}>
                  {pct !== null && (
                    <div className="cs-progress"><span className="bar"><span style={{ width: `${pct}%` }} /></span>
                      <span className="small num">{progress!.done}/{progress!.total} · {pct}%</span></div>
                  )}
                  <ol className="kw-list">{brief?.next_items.map((i) => (
                    <li key={i.id}><span className="badge num">{t('phase')} {i.phase}</span> {i.name}
                      {i.tooth && <span className="num"> · {i.tooth}{i.surfaces && ` ${i.surfaces}`}</span>}
                      {i.priority === 'urgent' && <span className="badge urgent">!</span>}</li>
                  ))}</ol>
                </Card>
                <Card icon="tasks" title={t('wsTasks')} count={brief?.tasks.length}
                  empty={brief && !brief.tasks.length ? t('csNoTasks') : false}>
                  <ul className="kw-list">{brief?.tasks.map((x) => (
                    <li key={x.id}><span className="tag">{t(`task_${x.kind}` as TextKey)}</span> {x.title}
                      {x.due_date && <span className="muted small num"> · {x.due_date}</span>}</li>))}</ul>
                </Card>
              </div>
              <div className="kw-row">
                <Card icon="lab" title={t('tabLab')} count={brief?.labs.length} empty={brief && !brief.labs.length ? t('csNoLab') : false}
                  action={{ label: t('csOpen'), onClick: () => setTool('lab') }}>
                  <ul className="kw-list">{brief?.labs.map((l) => <li key={l.id}><span className="num">{l.code}</span> {l.title} · <strong>{t(`lab_${l.status}` as TextKey)}</strong>
                    {l.due_on && <span className="muted small num"> · {l.due_on}</span>}</li>)}</ul>
                </Card>
                <Card icon="note" title={t('wsLastNotes')} empty={brief && !brief.notes.length && !brief.last_rx && !brief.perio && !brief.endo.length ? t('csNoNotes') : false}
                  action={{ label: t('tlAddNote'), onClick: () => setTool('timeline') }}>
                  <ul className="kw-list">
                    {brief?.notes.map((n) => <li key={n.id} className="small"><span className="muted num">{n.at.slice(0, 10)}</span> {n.tooth && <span className="badge num">{n.tooth}</span>} {n.body}</li>)}
                    {brief?.last_rx && <li className="small"><strong>℞</strong> {brief.last_rx.drugs.join('، ')} <span className="muted num">· {brief.last_rx.at.slice(0, 10)}</span></li>}
                    {brief?.perio && <li className="small"><strong>{t('tabPerio')}:</strong> <span className="num">{brief.perio.date}</span> · {t('perioBop')} <span className="num">{brief.perio.bop_pct ?? '—'}%</span> · {t('perioSites6')} <span className="num">{brief.perio.sites_6}</span></li>}
                    {brief?.endo.map((e) => <li key={e.id} className="small"><strong>{t('tabEndo')}:</strong> <span className="badge num">{e.tooth}</span> {t('endo_open')}</li>)}
                  </ul>
                </Card>
              </div>
            </>
          )}
        </div>

        <aside className="studio-side">
          <Card icon="clock" title={t('nextInLine')} count={line.length} empty={line.length ? false : t('noOneWaiting')}>
            {line.map((a) => (
              <div key={a.id} className="visit-row">
                <span className="queue-no num">{a.queue_number}</span>
                <div className="visit-who">
                  <button className="link" onClick={() => onOpenPatient(a.patient_id)}><strong>{a.patient_name}</strong></button>
                  {flags.includes(a.patient_id) && <span className="badge danger">⚠ {t('allergyWarning')}</span>}
                </div>
                <span className="muted small num">{time(a)}</span>
              </div>
            ))}
          </Card>
          <Card icon="calendar" title={t('notArrived')} count={notArrived.length} empty={notArrived.length ? false : t('csNoneLeft')}>
            {notArrived.map((a) => (
              <div key={a.id} className="visit-row"><span className="num visit-time">{time(a)}</span><div className="visit-who"><strong>{a.patient_name}</strong></div><span /></div>
            ))}
          </Card>
          <Card icon="done" title={t('finishedWithMe')} count={seen.length} empty={seen.length ? false : t('csNoneYet')}>
            {seen.map((a) => (
              <div key={a.id} className="visit-row">
                <span className="queue-no num">{a.queue_number ?? '—'}</span>
                <div className="visit-who"><strong>{a.patient_name}</strong> <span className="muted small">{t(a.status === 'completed' ? 'csLeft' : 'csAtReception')}</span></div>
                {a.status === 'reception' && <button className="btn small ghost" disabled={busy || !!current} onClick={() => setStatus(a, 'with_doctor')}>{t('undo_end_session')}</button>}
              </div>
            ))}
          </Card>
        </aside>
      </div>

      {tool && patient && (
        <SidePanel title={`${t((TOOLS.find((x) => x[0] === tool)![2]))} — ${patient.name}`} icon={TOOLS.find((x) => x[0] === tool)![1]}
          wide={tool === 'chart' || tool === 'chart_plan' || tool === 'perio' || tool === 'lab'} onClose={closeTool}>
          {tool === 'chart' && <DentalChart me={me} patientId={patient.id} patientName={patient.name} appointmentId={current?.id ?? null} />}
          {tool === 'chart_plan' && (
            <div className="side-by-side">
              <div><DentalChart me={me} patientId={patient.id} patientName={patient.name} appointmentId={current?.id ?? null} /></div>
              <div><PlansTab me={me} patient={patient} rooms={rooms} /></div>
            </div>
          )}
          {tool === 'plans' && <PlansTab me={me} patient={patient} rooms={rooms} />}
          {tool === 'perio' && <PerioTab me={me} patient={patient} />}
          {tool === 'endo' && <EndoTab me={me} patient={patient} />}
          {tool === 'rx' && <PrescriptionsTab me={me} patient={patient} />}
          {tool === 'lab' && <LabCenter me={me} rooms={rooms} patientId={patient.id} />}
          {tool === 'consents' && <ConsentsTab me={me} patient={patient} />}
          {tool === 'timeline' && <TimelineTab me={me} patient={patient} />}
          {tool === 'files' && <AttachmentsTab patientId={patient.id} canUpload={me.permissions.includes('attachments.upload' as never)}
            canDelete={false} format={(d) => new Date(d).toLocaleString('en-GB', { timeZone: me.timezone, hour12: false })} />}
        </SidePanel>
      )}
    </div>
  );
}
