import { renderSVG } from 'uqr';
import { formatMoney } from '../../api';
import { useLang } from '../../i18n';
import type { Me } from '../../types';
import { QC_CHECKS, STATUS_ICON, statusLabel, teethText, workLabel, type LabDetail, type LabOrder } from './labMeta';

export type DocKind = 'work_order' | 'delivery' | 'remake' | 'status';

/** The QR carries only the order number (e.g. LAB-000123): no name, no medical data. */
export function OrderQR({ code, size = 84 }: { code: string; size?: number }) {
  return <span className="qr" style={{ width: size, height: size }} role="img" aria-label={code}
    dangerouslySetInnerHTML={{ __html: renderSVG(code, { border: 1 }) }} />;
}

function Head({ me, title, o }: { me: Me; title: string; o?: { code: string } }) {
  const { t } = useLang();
  return (
    <div className="print-header doc-head">
      {me.has_logo && <img src="/api/clinic/logo" alt="" />}
      <div className="grow"><strong>{me.clinic}</strong><div className="doc-title">{title}</div>
        <div className="muted small num">{t('labPrintedOn')} {new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone }).format(new Date())}</div></div>
      {o && <div className="doc-code"><OrderQR code={o.code} /><div className="num">{o.code}</div></div>}
    </div>
  );
}

/** Patient details shared with the lab are the minimum: name only (no phone, history or allergies). */
function Basics({ o }: { o: LabDetail }) {
  const { t } = useLang();
  const row = (label: string, value: React.ReactNode) => value ? <tr><th>{label}</th><td>{value}</td></tr> : null;
  return (
    <table className="doc-table"><tbody>
      {row(t('patient'), o.patient_name)}
      {row(t('doctor'), o.doctor_name)}
      {row(t('labLab'), o.lab ? `${o.lab.name}${o.lab.phone ? ` · ${o.lab.phone}` : ''}` : '')}
      {row(t('labWorkType'), `${t(workLabel(o.work_type))} — ${o.title}`)}
      {row(t('labTeeth'), <span className="num">{teethText(o, t)}</span>)}
      {row(t('labMaterial'), o.material)}
      {row(t('labShade'), o.shades.length ? <span className="num">{o.shades.join(' / ')} ({t(`shade_${o.shade_system}` as never)})</span> : '')}
      {row(t('labSentOn'), o.sent_on && <span className="num">{o.sent_on}</span>)}
      {row(t('labDue'), o.due_on && <span className="num">{o.due_on}</span>)}
      {row(t('labAttempt'), o.attempt > 1 ? <span className="num">{o.attempt}</span> : '')}
      {row(t('labUrgent'), o.priority === 'urgent' ? '✓' : '')}
    </tbody></table>
  );
}

function Signatures({ left, right }: { left: string; right: string }) {
  return <div className="doc-sign"><span>{left}: ____________________</span><span>{right}: ____________________</span></div>;
}

export function LabDoc({ me, o, kind }: { me: Me; o: LabDetail; kind: DocKind }) {
  const { t } = useLang();
  const lastQc = [...o.events].reverse().find((e) => e.kind === 'qc');
  const lastIssue = [...o.events].reverse().find((e) => e.kind === 'status' && (e.to === 'remake' || e.to === 'needs_adjustment'));
  return (
    <div className="print-scope print-only-block lab-doc">
      <Head me={me} o={o} title={t(`doc_${kind}` as never)} />
      <Basics o={o} />
      {kind === 'work_order' && <>
        {o.specs && <><h3>{t('labSpecs')}</h3><p className="pre">{o.specs}</p></>}
        {o.stages.length > 0 && <><h3>{t('labStages')}</h3><ol>{o.stages.map((s) => <li key={s.name}>{s.name}</li>)}</ol></>}
        {o.notes && <><h3>{t('notes')}</h3><p className="pre">{o.notes}</p></>}
        {o.attachments.length > 0 && <p className="small">{t('labFilesSent')}: {o.attachments.map((a) => a.filename).join('، ')}</p>}
        <Signatures left={t('doctor')} right={t('labReceivedBy')} />
      </>}
      {kind === 'delivery' && <>
        <h3>{t('labQcReceive')}</h3>
        <table className="doc-table checks"><tbody>{QC_CHECKS.map((c) => (
          <tr key={c}><th>{t(`qc_${c}` as never)}</th><td>☐ {t('qcv_ok')}  ☐ {t('qcv_fail')}  ☐ {t('qcv_na')}</td></tr>
        ))}</tbody></table>
        <p>{t('notes')}: ______________________________________________</p>
        <Signatures left={t('labDeliveredBy')} right={t('labReceivedBy')} />
      </>}
      {kind === 'remake' && <>
        <h3>{t(o.status === 'remake' ? 'labGo_remake' : 'labGo_needs_adjustment')}</h3>
        <p><strong>{t('labReason')}:</strong> {String(lastIssue?.data.reason ?? lastIssue?.note ?? '')}</p>
        {lastQc && <ul>{Object.entries(lastQc.data.checks as Record<string, string> ?? {}).filter(([, v]) => v === 'fail')
          .map(([k]) => <li key={k}>✕ {t(`qc_${k}` as never)}</li>)}</ul>}
        {Boolean(lastIssue?.data.responsible) && <p><strong>{t('labResponsible')}:</strong> {t(`resp_${lastIssue!.data.responsible}` as never)}</p>}
        <Signatures left={t('doctor')} right={t('labReceivedBy')} />
      </>}
      {kind === 'status' && <>
        <p><strong>{t('status')}:</strong> {STATUS_ICON[o.status]} {t(statusLabel(o.status))}</p>
        <table className="doc-table"><thead><tr><th>{t('labWhen')}</th><th>{t('labEvent')}</th><th>{t('labBy')}</th></tr></thead>
          <tbody>{o.events.filter((e) => e.kind === 'status' || e.kind === 'created').map((e) => (
            <tr key={e.id}><td className="num">{new Intl.DateTimeFormat('en-GB', { timeZone: me.timezone, dateStyle: 'short', timeStyle: 'short', hour12: false }).format(new Date(e.at))}</td>
              <td>{e.to ? t(statusLabel(e.to)) : ''}{e.note ? ` — ${e.note}` : ''}</td><td>{e.user_name || t('labSystem')}</td></tr>
          ))}</tbody></table>
      </>}
      <p className="muted small">{t('labPrintNote')}</p>
    </div>
  );
}

export type Statement = {
  lab: { id: number; name: string }; date_from: string; date_to: string; totals: Record<string, string>;
  orders: (LabOrder & { cost: string; currency: string; cost_is_actual: boolean })[];
};

export function StatementDoc({ me, s }: { me: Me; s: Statement }) {
  const { t } = useLang();
  return (
    <div className="print-scope print-only-block lab-doc">
      <Head me={me} title={`${t('doc_statement')} — ${s.lab.name}`} />
      <p className="num">{s.date_from} → {s.date_to}</p>
      <table className="doc-table"><thead><tr><th>{t('labNumber')}</th><th>{t('patient')}</th><th>{t('labWork')}</th><th>{t('labTeeth')}</th>
        <th>{t('status')}</th><th>{t('labSentOn')}</th><th>{t('labCost')}</th></tr></thead>
        <tbody>{s.orders.map((o) => (
          <tr key={o.id}><td className="num">{o.code}</td><td>{o.patient_name}</td><td>{o.title}</td><td className="num">{teethText(o, t)}</td>
            <td>{t(statusLabel(o.status))}</td><td className="num">{o.sent_on ?? '—'}</td>
            <td className="num">{formatMoney(o.cost)} {o.currency}{o.cost_is_actual ? '' : ' *'}</td></tr>
        ))}</tbody></table>
      {Object.entries(s.totals).map(([c, v]) => <p key={c}><strong>{t('labTotal')}: <span className="num">{formatMoney(v)} {c}</span></strong></p>)}
      <p className="muted small">{t('labStatementNote')}</p>
    </div>
  );
}
