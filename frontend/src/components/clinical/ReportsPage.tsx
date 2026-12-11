import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { Me } from '../../types';
import { SmartAlerts, type SmartAlert } from './SmartAlerts';

type Row = { patient_id: number; patient_name: string; phone: string; alerts: SmartAlert[] };
type Report = {
  date_from: string; date_to: string; own_only: boolean; new_patients: number;
  visits: { booked: number; completed: number; no_show: number; cancelled: number; patients_seen: number; no_show_pct: number | null };
  procedures: { total: number; top: { name: string; count: number }[] }; diagnoses: { code: string; count: number }[];
  prescriptions: { total: number; top: { drug: string; count: number }[] };
  plans: { created: number; accepted: number; declined: number; acceptance_pct: number | null };
  other: { consents_signed: number; perio_exams: number; endo_closed: number; lab_orders: number };
  per_doctor: { doctor_id: number; name: string; visits: number; procedures: number; prescriptions: number }[];
};

/** Follow-up worklist (who needs what, from the rules) and the clinical report of a period. */
export default function ReportsPage({ me, onOpenPatient }: { me: Me; onOpenPatient: (id: number, tab?: string) => void }) {
  const { t } = useLang();
  const canReport = me.role === 'owner' || me.permissions.includes('reports.view' as never);
  const [view, setView] = useState<'worklist' | 'report'>('worklist');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [level, setLevel] = useState('');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone }).format(new Date());
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');

  useEffect(() => { if (view === 'worklist') api<Row[]>('insights/worklist').then(setRows).catch((e) => setError(errorMessage(t, e))); }, [view, t]);
  useEffect(() => {
    if (view === 'report' && canReport) api<Report>(`reports/clinical?date_from=${from}&date_to=${to}`).then(setReport).catch((e) => setError(errorMessage(t, e)));
  }, [view, from, to, canReport, t]);

  const shown = (rows ?? []).filter((r) => !level || r.alerts.some((a) => a.level === level));
  const tile = (label: string, v: number | string | null) => <div className="lab-kpi static"><strong className="num">{v ?? '—'}</strong><span>{label}</span></div>;
  return (
    <section className="card reports-page print-scope">
      <div className="row no-print">
        <h1>{t('navReports')}</h1>
        <div className="segmented" role="tablist">
          <button role="tab" aria-selected={view === 'worklist'} onClick={() => setView('worklist')}>{t('repWorklist')}</button>
          {canReport && <button role="tab" aria-selected={view === 'report'} onClick={() => setView('report')}>{t('repClinical')}</button>}
        </div>
      </div>
      {error && <p role="alert" className="alert">{error}</p>}

      {view === 'worklist' && (
        <>
          <p className="muted small">{t('repWorklistHint')}</p>
          <div className="row start no-print">
            {['', 'danger', 'warn', 'info'].map((l) => (
              <button key={l} className={`chip${level === l ? ' on' : ''}`} onClick={() => setLevel(l)}>{t(l ? `repLevel_${l}` as TextKey : 'repAll')}
                <span className="muted num"> {(rows ?? []).filter((r) => !l || r.alerts.some((a) => a.level === l)).length}</span></button>
            ))}
          </div>
          {rows && shown.length === 0 && <p className="muted">{t('repNothing')}</p>}
          <ul className="worklist">
            {shown.map((r) => (
              <li key={r.patient_id} className="card">
                <div className="row"><button className="link" onClick={() => onOpenPatient(r.patient_id)}><strong>{r.patient_name}</strong></button>
                  {r.phone && <a className="num muted small" href={`tel:${r.phone}`}>{r.phone}</a>}</div>
                <SmartAlerts alerts={r.alerts} compact onOpen={(tab) => onOpenPatient(r.patient_id, tab)} />
              </li>
            ))}
          </ul>
        </>
      )}

      {view === 'report' && canReport && (
        <>
          <div className="print-only print-header"><strong>{me.clinic}</strong><div>{t('repClinical')} · <span className="num">{from} → {to}</span></div></div>
          <div className="row start no-print">
            <label className="inline-field">{t('labFrom')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="inline-field">{t('labTo')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button className="btn ghost small" onClick={() => window.print()}>⎙ {t('print')}</button>
          </div>
          {report && (
            <>
              {report.own_only && <p className="muted small">{t('repOwnOnly')}</p>}
              <div className="lab-kpis">
                {tile(t('repVisitsDone'), report.visits.completed)}
                {tile(t('repPatientsSeen'), report.visits.patients_seen)}
                {!report.own_only && tile(t('repNewPatients'), report.new_patients)}
                {tile(t('repNoShow'), report.visits.no_show_pct === null ? null : `${report.visits.no_show_pct}%`)}
                {tile(t('repProcedures'), report.procedures.total)}
                {tile(t('repPrescriptions'), report.prescriptions.total)}
                {tile(t('repAcceptance'), report.plans.acceptance_pct === null ? null : `${report.plans.acceptance_pct}%`)}
                {tile(t('repConsents'), report.other.consents_signed)}
                {tile(t('repPerio'), report.other.perio_exams)}
                {tile(t('repEndo'), report.other.endo_closed)}
                {tile(t('repLab'), report.other.lab_orders)}
              </div>
              <div className="rep-grid">
                <RankTable title={t('repTopProcedures')} rows={report.procedures.top.map((x) => [x.name, x.count])} />
                <RankTable title={t('repTopDiagnoses')} rows={report.diagnoses.map((x) => [t(`code_${x.code}` as TextKey), x.count])} />
                <RankTable title={t('repTopDrugs')} rows={report.prescriptions.top.map((x) => [x.drug, x.count])} />
              </div>
              {report.per_doctor.length > 0 && (
                <div className="table-wrap"><table className="table">
                  <thead><tr><th>{t('doctor')}</th><th>{t('repVisitsDone')}</th><th>{t('repProcedures')}</th><th>{t('repPrescriptions')}</th></tr></thead>
                  <tbody>{report.per_doctor.map((d) => <tr key={d.doctor_id}><td>{d.name}</td><td className="num">{d.visits}</td><td className="num">{d.procedures}</td><td className="num">{d.prescriptions}</td></tr>)}</tbody>
                </table></div>
              )}
              <p className="muted small">{t('repNote')}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function RankTable({ title, rows }: { title: string; rows: [string, number][] }) {
  const { t } = useLang();
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="rank">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted small">{t('repNone')}</p> : (
        <ul className="reasons">{rows.map(([n, c]) => (
          <li key={n}><span>{n}</span><span className="bar"><span style={{ width: `${(100 * c) / max}%`, background: 'var(--green)' }} /></span><span className="num">{c}</span></li>
        ))}</ul>
      )}
    </div>
  );
}
