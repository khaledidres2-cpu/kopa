import { useEffect, useState } from 'react';
import { api, formatMoney } from '../../api';
import { errorMessage, useLang } from '../../i18n';
import type { Me } from '../../types';
import LibraryPicker from '../library/LibraryPicker';
import type { LibraryItem } from '../library/libraryMeta';
import { StatementDoc, type Statement } from './LabDocs';
import { WORK_ICON, workLabel } from './labMeta';

type Figures = {
  orders: number; deliveries: number; avg_days: number | null; on_time_pct: number | null; late_pct: number | null;
  remake_pct: number | null; remakes: number; adjustments: number; reasons: { reason: string; count: number }[];
  costs: Record<string, string>; avg_cost: Record<string, string>; remake_costs: Record<string, Record<string, string>>;
};
type Stats = { date_from: string; date_to: string; total: Figures; labs: (Figures & { lab_id: number | null; lab_name: string })[];
  work_types: (Figures & { work_type: string })[] };

/** Lab performance from the real records of the chosen period (no estimates, nothing invented). */
export default function LabStats({ me }: { me: Me }) {
  const { t } = useLang();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone }).format(new Date());
  const ago = (days: number) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
  const [from, setFrom] = useState(ago(90));
  const [to, setTo] = useState(today);
  const [data, setData] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [lab, setLab] = useState<LibraryItem | null>(null);
  const [statement, setStatement] = useState<Statement | null>(null);

  useEffect(() => {
    api<Stats>(`lab/stats?date_from=${from}&date_to=${to}`).then(setData).catch((e) => setError(errorMessage(t, e)));
  }, [from, to, t]);

  async function printStatement() {
    if (!lab) return;
    try {
      setStatement(await api<Statement>(`lab/statement?lab_id=${lab.id}&date_from=${from}&date_to=${to}`));
      setTimeout(() => window.print(), 80);
    } catch (e) { setError(errorMessage(t, e)); }
  }

  const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
  const money = (m: Record<string, string>) => Object.entries(m).filter(([, v]) => Number(v) > 0).map(([c, v]) => `${formatMoney(v)} ${c}`).join(' + ') || '—';
  const best = data && data.labs.length > 1 ? Math.max(...data.labs.map((l) => l.on_time_pct ?? -1)) : null;
  return (
    <div className="lab-stats">
      <div className="row start">
        <label className="inline-field">{t('labFrom')}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline-field">{t('labTo')}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {[30, 90, 365].map((d) => <button key={d} className="btn small ghost" onClick={() => { setFrom(ago(d)); setTo(today); }}>{t(`labLast${d}` as never)}</button>)}
      </div>
      {error && <p className="alert">{error}</p>}
      {data && (
        <>
          <div className="lab-kpis">
            <Tile label={t('labStatOrders')} value={String(data.total.orders)} />
            <Tile label={t('labStatAvgDays')} value={data.total.avg_days === null ? '—' : String(data.total.avg_days)} />
            <Tile label={t('labStatOnTime')} value={pct(data.total.on_time_pct)} bar={data.total.on_time_pct} />
            <Tile label={t('labStatLate')} value={pct(data.total.late_pct)} bar={data.total.late_pct} bad />
            <Tile label={t('labStatRemake')} value={pct(data.total.remake_pct)} bar={data.total.remake_pct} bad />
            <Tile label={t('labStatCost')} value={money(data.total.costs)} />
          </div>
          {data.total.orders === 0 && <p className="muted">{t('labStatEmpty')}</p>}

          {data.labs.length > 0 && <>
            <h3>{t('labStatByLab')}</h3>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{t('labLab')}</th><th>{t('labStatOrders')}</th><th>{t('labStatAvgDays')}</th><th>{t('labStatOnTime')}</th>
                <th>{t('labStatLate')}</th><th>{t('labStatRemake')}</th><th>{t('labStatCost')}</th><th>{t('labStatAvgCost')}</th></tr></thead>
              <tbody>{data.labs.map((l) => (
                <tr key={l.lab_id ?? 0}>
                  <td>{l.lab_name || t('labNoLab')}{best !== null && l.on_time_pct === best && best >= 0 && <span className="badge"> ★</span>}</td>
                  <td className="num">{l.orders}</td><td className="num">{l.avg_days ?? '—'}</td>
                  <td><Bar v={l.on_time_pct} /></td><td><Bar v={l.late_pct} bad /></td><td><Bar v={l.remake_pct} bad /></td>
                  <td className="num">{money(l.costs)}</td><td className="num">{money(l.avg_cost)}</td>
                </tr>
              ))}</tbody></table></div>
          </>}

          {data.work_types.length > 0 && <>
            <h3>{t('labStatByWork')}</h3>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{t('labWorkType')}</th><th>{t('labStatOrders')}</th><th>{t('labStatAvgDays')}</th><th>{t('labStatOnTime')}</th><th>{t('labStatRemake')}</th><th>{t('labStatAvgCost')}</th></tr></thead>
              <tbody>{data.work_types.map((w) => (
                <tr key={w.work_type}><td>{WORK_ICON[w.work_type as keyof typeof WORK_ICON]} {t(workLabel(w.work_type))}</td>
                  <td className="num">{w.orders}</td><td className="num">{w.avg_days ?? '—'}</td><td><Bar v={w.on_time_pct} /></td>
                  <td><Bar v={w.remake_pct} bad /></td><td className="num">{money(w.avg_cost)}</td></tr>
              ))}</tbody></table></div>
          </>}

          {data.total.reasons.length > 0 && <>
            <h3>{t('labStatReasons')}</h3>
            <ul className="reasons">{data.total.reasons.map((r) => (
              <li key={r.reason}><span>{r.reason}</span><span className="bar"><span style={{ width: `${(100 * r.count) / data.total.reasons[0].count}%` }} /></span>
                <span className="num">{r.count}</span></li>
            ))}</ul>
          </>}
          {Object.keys(data.total.remake_costs).length > 0 && (
            <p className="small">{t('labRemakeCost')}: {Object.entries(data.total.remake_costs).map(([c, r]) =>
              Object.entries(r).map(([who, v]) => `${t(`resp_${who}` as never)} ${formatMoney(v)} ${c}`).join(' · ')).join(' · ')}</p>
          )}

          <fieldset>
            <legend>{t('doc_statement')}</legend>
            <div className="row start">
              <LibraryPicker kind="lab" value={lab} onPick={setLab} placeholder={t('labLabHint')} />
              <button className="btn" disabled={!lab} onClick={printStatement}>⎙ {t('labPrintStatement')}</button>
            </div>
            <p className="muted small">{t('labStatementNote')}</p>
          </fieldset>
        </>
      )}
      {statement && <StatementDoc me={me} s={statement} />}
    </div>
  );
}

function Tile({ label, value, bar, bad }: { label: string; value: string; bar?: number | null; bad?: boolean }) {
  return (
    <div className={`lab-kpi static${bad && bar ? ' bad' : ''}`}>
      <strong className="num">{value}</strong><span>{label}</span>
      {bar !== undefined && bar !== null && <span className="mini-bar"><span style={{ width: `${bar}%` }} /></span>}
    </div>
  );
}

function Bar({ v, bad }: { v: number | null; bad?: boolean }) {
  if (v === null) return <span className="muted">—</span>;
  return <span className={`cell-bar${bad ? ' bad' : ''}`}><span style={{ width: `${v}%` }} /><b className="num">{v}%</b></span>;
}
