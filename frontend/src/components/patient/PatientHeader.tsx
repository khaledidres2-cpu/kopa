import { AlertTriangle, ArrowLeft, ArrowRight, CalendarPlus, Check, CircleDollarSign, HeartPulse, LogIn, LogOut, MoreHorizontal, Pencil, Wallet } from 'lucide-react';
import { useLang, type TextKey } from '../../i18n';
import type { Appointment, Me, PatientFile, Room } from '../../types';
import WhatsAppButton from '../crm/WhatsAppButton';
import type { Account } from '../finance/AccountTab';
import { localDay, useMoney } from '../finance/shared';
import { initialsOf } from '../shell/Sidebar';
import Menu from '../ui/Menu';

/** The clinic's operating path for a visit. Payment comes BEFORE treatment (initial payment at reception);
 *  settlement after treatment only when something is still owed. */
export const FLOW = ['reception', 'prepay', 'waiting', 'exam', 'plan', 'treatment', 'settle', 'leave'] as const;
export type FlowStep = typeof FLOW[number];
type StepState = 'done' | 'current' | 'todo' | 'skipped';
export type FlowAction = 'checkin' | 'prepay' | 'settle' | 'finish' | null;

/** Works out where today's visit is from the real records (appointment status, today's payments, plans, work done). */
export function visitFlow(me: Me, visit: Appointment | null, acc: Account | null, today: string) {
  if (!visit) return null;
  const st = visit.status;
  const arrived = !['booked', 'cancelled', 'no_show'].includes(st);
  const seen = ['reception', 'completed'].includes(st);
  const inChair = ['called', 'with_doctor'].includes(st);
  const paidToday = acc?.payments.some((p) => p.kind === 'payment' && p.status !== 'void' && p.status !== 'rejected' && localDay(p.created_at, me.timezone) === today) ?? false;
  const planOk = acc?.plans.some((p) => p.status === 'accepted') ?? false;
  const workToday = (acc?.unbilled.some((u) => u.completed_at && localDay(u.completed_at, me.timezone) === today) ?? false)
    || (acc?.invoices.some((i) => i.status === 'issued' && i.issued_at && localDay(i.issued_at, me.timezone) === today) ?? false);
  const owes = acc ? Number(acc.balance.due) > 0 || acc.unbilled.length > 0 : false;
  const state: Record<FlowStep, StepState> = {
    reception: arrived ? 'done' : 'current',
    prepay: !acc ? 'skipped' : paidToday ? 'done' : arrived && !seen ? 'current' : seen ? 'skipped' : 'todo',
    waiting: inChair || seen ? 'done' : st === 'waiting' ? 'current' : 'todo',
    exam: seen ? 'done' : inChair ? 'current' : 'todo',
    plan: planOk && (inChair || seen) ? 'done' : seen ? 'skipped' : 'todo',
    treatment: workToday && (inChair || seen) ? 'done' : seen ? 'skipped' : inChair ? 'current' : 'todo',
    settle: !acc ? 'skipped' : seen && !owes ? 'done' : st === 'reception' && owes ? 'current' : 'todo',
    leave: st === 'completed' ? 'done' : st === 'reception' && !owes ? 'current' : 'todo',
  };
  if (state.prepay === 'current' && st !== 'waiting') state.prepay = 'todo';
  const canFlow = me.role === 'owner' || me.permissions.includes('appointments.flow' as never);
  const canBill = me.role === 'owner' || me.permissions.includes('finance.bill' as never);
  let action: FlowAction = null;
  if (st === 'booked' && canFlow) action = 'checkin';
  else if (st === 'waiting' && !paidToday && canBill && acc) action = 'prepay';
  else if (st === 'reception' && owes && canBill) action = 'settle';
  else if (st === 'reception' && !owes && canFlow) action = 'finish';
  return { state, action, status: st };
}

const STEP_LABEL: Record<FlowStep, TextKey> = { reception: 'flowReception', prepay: 'flowPrepay', waiting: 'flowWaiting', exam: 'flowExam',
  plan: 'flowPlan', treatment: 'flowTreatment', settle: 'flowSettle', leave: 'flowLeave' };

export function VisitStepper({ flow }: { flow: NonNullable<ReturnType<typeof visitFlow>> }) {
  const { t } = useLang();
  return (
    <ol className="ui-steps" aria-label={t('flowTitle')}>
      {FLOW.map((k, i) => (
        <li key={k} className={`ui-step ${flow.state[k]}`} aria-current={flow.state[k] === 'current' ? 'step' : undefined}>
          <span className="dot">{flow.state[k] === 'done' ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
          <span>{t(STEP_LABEL[k])}</span>
        </li>
      ))}
    </ol>
  );
}

/** Compact patient header: identity, today's status, the few signals that matter, and ONE next action. */
export default function PatientHeader({ me, file, rooms, visit, account, alertsCount, onBack, onGroup, onAction, onBook, onEdit }: {
  me: Me; file: PatientFile; rooms: Room[]; visit: Appointment | null; account: Account | null; alertsCount: number;
  onBack: () => void; onGroup: (g: 'overview' | 'medical' | 'accounts') => void; onAction: (a: Exclude<FlowAction, null>) => void;
  onBook?: () => void; onEdit?: () => void;
}) {
  const { t, lang } = useLang();
  const money = useMoney();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: me.timezone });
  const flow = visitFlow(me, visit, account, today);
  const age = file.birth_date ? Math.floor((Date.now() - new Date(file.birth_date).getTime()) / (365.25 * 86400000)) : null;
  const due = account ? Number(account.balance.due) : 0;
  const conditions = file.medical?.conditions ?? [];
  const room = visit ? rooms.find((r) => r.id === visit.room_id) : null;
  const time = visit ? new Date(visit.start).toLocaleTimeString('en-GB', { timeZone: me.timezone, hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const Back = lang === 'ar' ? ArrowRight : ArrowLeft;
  const actions: Record<Exclude<FlowAction, null>, { label: TextKey; icon: typeof LogIn }> = {
    checkin: { label: 'flowDoCheckin', icon: LogIn }, prepay: { label: 'flowDoPrepay', icon: Wallet },
    settle: { label: 'flowDoSettle', icon: CircleDollarSign }, finish: { label: 'flowDoFinish', icon: LogOut },
  };
  const act = flow?.action ? actions[flow.action] : null;

  return (
    <header className="pf-header ui-card">
      <div className="pf-id">
        <button className="ui-btn ghost icon sm pf-back" onClick={onBack} aria-label={t('backToList')} title={t('backToList')}><Back size={18} /></button>
        <span className="avatar lg" aria-hidden>{initialsOf(file.name)}</span>
        <div className="pf-who">
          <h1>{file.name}</h1>
          <p className="pf-meta">
            <span>{t('pfFileNo')} <b className="num">{String(file.id).padStart(5, '0')}</b></span>
            {age !== null && <span><b className="num">{age}</b> {t('years')}</span>}
            {file.gender && <span>{t(file.gender === 'male' ? 'male' : 'female')}</span>}
            {file.phone && <span className="num" dir="ltr">{file.phone}</span>}
          </p>
        </div>
        <div className="pf-actions">
          {act && flow?.action && (
            <button className="ui-btn primary" onClick={() => onAction(flow.action!)}><act.icon size={17} /> {t(act.label)}</button>
          )}
          {file.phone && <WhatsAppButton small phone={file.phone} kind="general" vars={{ name: file.name.split(' ')[0], clinic: me.clinic }} patientId={file.id} label="" />}
          <Menu label={t('pfMore')} className="ui-btn icon" trigger={<MoreHorizontal size={18} />}>
            {(close) => <>
              {onBook && <button role="menuitem" onClick={() => { close(); onBook(); }}><CalendarPlus size={16} /> {t('newAppointment')}</button>}
              {onEdit && <button role="menuitem" onClick={() => { close(); onEdit(); }}><Pencil size={16} /> {t('pfEditDetails')}</button>}
              {account && <button role="menuitem" onClick={() => { close(); onGroup('accounts'); }}><Wallet size={16} /> {t('pfGroupAccounts')}</button>}
            </>}
          </Menu>
        </div>
      </div>

      <div className="pf-signals">
        {visit ? (
          <span className={`ui-chip ${visit.status === 'with_doctor' || visit.status === 'called' ? 'info' : visit.status === 'completed' ? 'ok' : ''}`}>
            <span className={`pf-dot st-${visit.status}`} /> {t('pfToday')} <span className="num">{time}</span> · {t(visit.status as TextKey)}{room && ` · ${room.name}`}
            {visit.queue_number ? <> · #<b className="num">{visit.queue_number}</b></> : null}
          </span>
        ) : <span className="ui-chip">{t('pfNoVisitToday')}</span>}
        {file.allergies && file.allergies.length > 0 && (
          <button className="ui-chip bad" onClick={() => onGroup('medical')} title={t('allergyWarning')}>
            <AlertTriangle size={14} /> <strong>{t('allergyWarning')}:</strong> {file.allergies.map((a) => a.allergen).join('، ')}
          </button>
        )}
        {conditions.length > 0 && (
          <button className="ui-chip warn" onClick={() => onGroup('medical')}>
            <HeartPulse size={14} /> {conditions.slice(0, 3).map((c) => t(`cond.${c}` as TextKey)).join('، ')}{conditions.length > 3 && ` +${conditions.length - 3}`}
          </button>
        )}
        {alertsCount > 0 && <button className="ui-chip info" onClick={() => onGroup('overview')}>{t('pfAlerts').replace('{n}', String(alertsCount))}</button>}
        {account && (
          <button className={`ui-chip ${due > 0 ? 'bad' : due < 0 ? 'ok' : ''}`} onClick={() => onGroup('accounts')}>
            <Wallet size={14} /> {due === 0 ? t('pfSettled') : <>{due < 0 ? t('finCredit') : t('finDueNow')}: <strong className="num">{money(Math.abs(due))}</strong></>}
            {account.unbilled.length > 0 && <> · {t('finUnbilledShort').replace('{n}', String(account.unbilled.length))}</>}
          </button>
        )}
      </div>

      {flow && (
        <div className="pf-flow">
          <VisitStepper flow={flow} />
        </div>
      )}
    </header>
  );
}
