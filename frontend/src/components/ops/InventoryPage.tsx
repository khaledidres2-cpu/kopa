import { useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage, useLang, type TextKey } from '../../i18n';
import type { Me } from '../../types';
import { localDay } from '../finance/shared';
import { Card, Kpi, SidePanel, WsHeader } from '../workspace/Kit';

type Item = { id: number; name: string; category: string; unit: string; code: string; supplier: string; location: string; reorder_level: string;
  tracks_expiry: boolean; active: boolean; stock: string; daily_use: string; days_left: number | null; next_expiry: string | null;
  expired_qty: string; shortage_60d: string; alerts: string[]; suggest_order: string | null; unit_cost?: string; value?: string;
  batches?: { id: number; lot: string; expiry_date: string | null; quantity: string; received_at: string }[];
  moves?: { kind: string; quantity: string; shortage: string; reason: string; by: string; at: string }[];
  used_by?: { procedure_id: number; procedure: string; quantity: string }[] };
const can = (me: Me, p: string) => me.role === 'owner' || me.permissions.includes(p as never);
const n = (x: string | number) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Stock by batch and expiry, with alerts (low, running out, expiring, expired, shortage) and procedure supplies. */
export default function InventoryPage({ me }: { me: Me }) {
  const { t } = useLang();
  const [items, setItems] = useState<Item[] | null>(null);
  const [tab, setTab] = useState<'items' | 'supplies'>('items');
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const load = () => api<Item[]>('stock/items').then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); }, []);
  const manage = can(me, 'inventory.manage');
  const count = (a: string) => items?.filter((i) => i.alerts.includes(a)).length ?? 0;
  const shown = (items ?? []).filter((i) => (!filter || i.alerts.includes(filter) || (filter === 'low' && i.alerts.includes('running_out')))
    && (!q || i.name.includes(q) || i.code.includes(q) || i.category.includes(q)));
  const value = items?.reduce((a, i) => a + Number(i.value ?? 0), 0);
  return (
    <div className="kw-page">
      <WsHeader title={t('navInventory')} />
      <div className="kw-kpis">
        <Kpi icon="grid" label={t('invItems')} value={items?.length ?? null} onClick={() => setFilter('')} />
        <Kpi icon="alert" label={t('invLow')} value={count('low') + count('running_out')} tone={count('low') ? 'bad' : ''} onClick={() => setFilter('low')} />
        <Kpi icon="clock" label={t('invExpiring')} value={count('expiring')} tone={count('expiring') ? 'warn' : ''} onClick={() => setFilter('expiring')} />
        <Kpi icon="alert" label={t('invExpired')} value={count('expired')} tone={count('expired') ? 'bad' : ''} onClick={() => setFilter('expired')} />
        <Kpi icon="activity" label={t('invShortage')} value={count('shortage')} tone={count('shortage') ? 'warn' : ''} onClick={() => setFilter('shortage')} />
        {value !== undefined && items?.some((i) => i.value !== undefined) && <Kpi icon="gauge" label={t('invValue')} value={n(value)} />}
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'items'} onClick={() => setTab('items')}>{t('invItems')}</button>
        <button role="tab" aria-selected={tab === 'supplies'} onClick={() => setTab('supplies')}>{t('invSupplies')}</button>
      </div>
      {tab === 'items' ? (
        <>
        <div className="row start">
          <input type="search" placeholder={t('invSearch')} value={q} onChange={(e) => setQ(e.target.value)} />
          {filter && <button className="btn small ghost" onClick={() => setFilter('')}>{t('all')} ✕</button>}
          {manage && <button className="btn primary" onClick={() => setOpen('new')}>+ {t('invNewItem')}</button>}
        </div>
        <Card icon="grid" title={t('invItems')} count={shown.length} empty={items && !items.length ? t('invNone') : false}>
          <table className="fin-table"><thead><tr><th>{t('invItem')}</th><th className="num">{t('invStock')}</th><th className="num">{t('invReorder')}</th>
            <th className="num">{t('invDaysLeft')}</th><th>{t('invNextExpiry')}</th><th>{t('status')}</th></tr></thead>
            <tbody>{shown.map((i) => (
              <tr key={i.id} className="clickable" onClick={() => setOpen(i.id)}>
                <td><strong>{i.name}</strong>{i.category && <span className="muted small"> · {i.category}</span>}</td>
                <td className="num">{n(i.stock)} <span className="muted small">{i.unit}</span></td><td className="num">{n(i.reorder_level)}</td>
                <td className="num">{i.days_left ?? '—'}</td><td className="num">{i.next_expiry ?? '—'}</td>
                <td>{i.alerts.map((a) => <span key={a} className={`badge inv-${a}`}>{t(`inv_${a}` as TextKey)}</span>)}</td>
              </tr>))}</tbody></table>
        </Card>
        </>
      ) : <Supplies me={me} items={items ?? []} />}
      {open === 'new' && <ItemForm onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
      {typeof open === 'number' && <ItemPanel me={me} id={open} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function ItemForm({ item, onClose, onSaved }: { item?: Item; onClose: () => void; onSaved: () => void }) {
  const { t } = useLang();
  const [f, setF] = useState({ name: item?.name ?? '', category: item?.category ?? '', unit: item?.unit ?? '', code: item?.code ?? '',
    supplier: item?.supplier ?? '', location: item?.location ?? '', reorder_level: item?.reorder_level ?? '0', unit_cost: item?.unit_cost ?? '0',
    tracks_expiry: item?.tracks_expiry ?? false, active: item?.active ?? true });
  const [error, setError] = useState('');
  const field = (k: keyof typeof f, label: TextKey, cls = '') => <label>{t(label)}<input className={cls} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <SidePanel title={item ? item.name : t('invNewItem')} icon="grid" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); setError('');
        try { await api(item ? `stock/items/${item.id}` : 'stock/items', f); onSaved(); } catch (err) { setError(errorMessage(t, err)); }
      }}>
        {field('name', 'name')}{field('category', 'invCategory')}{field('unit', 'invUnit')}{field('code', 'invCode')}
        {field('supplier', 'invSupplier')}{field('location', 'invLocation')}{field('reorder_level', 'invReorder', 'num')}{field('unit_cost', 'invUnitCost', 'num')}
        <label className="check"><input type="checkbox" checked={f.tracks_expiry} onChange={(e) => setF({ ...f, tracks_expiry: e.target.checked })} />{t('invTracksExpiry')}</label>
        {item && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t('active')}</label>}
        {error && <p className="alert">{error}</p>}
        <button className="btn primary">{t('save')}</button>
      </form>
    </SidePanel>
  );
}

function ItemPanel({ me, id, onClose }: { me: Me; id: number; onClose: () => void }) {
  const { t } = useLang();
  const [it, setIt] = useState<Item | null>(null);
  const [editing, setEditing] = useState(false);
  const [rec, setRec] = useState({ quantity: '', lot: '', expiry_date: '', unit_cost: '', note: '' });
  const [out, setOut] = useState({ kind: 'use', quantity: '', reason: '' });
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => api<Item>(`stock/items/${id}`).then(setIt).catch((e) => setError(errorMessage(t, e)));
  useEffect(() => { load(); }, [id]);
  async function run(path: string, body: object, reset: () => void) {
    setError(''); setMsg('');
    try { await api(path, body); reset(); setMsg(t('saved')); load(); } catch (e) { setError(errorMessage(t, e)); }
  }
  if (editing && it) return <ItemForm item={it} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />;
  const manage = can(me, 'inventory.manage');
  return (
    <SidePanel title={it?.name ?? t('loading')} icon="grid" onClose={onClose}>
      {error && <p className="alert">{error}</p>}{msg && <p className="success">{msg}</p>}
      {it && (
        <div className="kw-page">
          <div className="kw-kpis">
            <Kpi icon="grid" label={t('invStock')} value={`${n(it.stock)} ${it.unit}`} tone={it.alerts.includes('low') ? 'bad' : ''} />
            <Kpi icon="activity" label={t('invDailyUse')} value={n(it.daily_use)} />
            <Kpi icon="clock" label={t('invDaysLeft')} value={it.days_left ?? '—'} />
            {it.suggest_order && <Kpi icon="tasks" label={t('invSuggest')} value={n(it.suggest_order)} tone="warn" />}
          </div>
          {manage && <div className="row start"><button className="btn ghost" onClick={() => setEditing(true)}>{t('edit')}</button></div>}
          {manage && (
            <form className="form inv-form" onSubmit={(e) => { e.preventDefault(); run(`stock/items/${id}/receive`, { ...rec, expiry_date: rec.expiry_date || null, unit_cost: rec.unit_cost || null }, () => setRec({ quantity: '', lot: '', expiry_date: '', unit_cost: '', note: '' })); }}>
              <strong>{t('invReceive')}</strong>
              <div className="row start">
                <label>{t('invQty')}<input className="num short" required inputMode="decimal" value={rec.quantity} onChange={(e) => setRec({ ...rec, quantity: e.target.value })} /></label>
                <label>{t('invLot')}<input value={rec.lot} onChange={(e) => setRec({ ...rec, lot: e.target.value })} /></label>
                <label>{t('invExpiry')}<input type="date" required={it.tracks_expiry} value={rec.expiry_date} onChange={(e) => setRec({ ...rec, expiry_date: e.target.value })} /></label>
                {it.unit_cost !== undefined && <label>{t('invUnitCost')}<input className="num" inputMode="decimal" value={rec.unit_cost} onChange={(e) => setRec({ ...rec, unit_cost: e.target.value })} /></label>}
              </div>
              <button className="btn primary">{t('invReceive')}</button>
            </form>
          )}
          {manage && (
            <form className="form inv-form" onSubmit={(e) => { e.preventDefault(); run(`stock/items/${id}/move`, out, () => setOut({ kind: 'use', quantity: '', reason: '' })); }}>
              <strong>{t('invTakeOut')}</strong>
              <div className="row start">
                <select value={out.kind} onChange={(e) => setOut({ ...out, kind: e.target.value })}>
                  {['use', 'waste', 'expired', 'adjust'].map((k) => <option key={k} value={k}>{t(`mv_${k}` as TextKey)}</option>)}</select>
                <input className="num short" required inputMode="decimal" placeholder={t('invQty')} value={out.quantity} onChange={(e) => setOut({ ...out, quantity: e.target.value })} />
                <input className="grow" placeholder={t('invReason')} value={out.reason} onChange={(e) => setOut({ ...out, reason: e.target.value })} />
              </div>
              {out.kind === 'adjust' && <p className="muted small">{t('invAdjustHint')}</p>}
              <button className="btn">{t('save')}</button>
            </form>
          )}
          <Card icon="calendar" title={t('invBatches')} empty={it.batches?.length ? false : t('invNoBatches')}>
            <ul className="kw-list">{it.batches?.map((b) => <li key={b.id} className="row start"><span className="grow">{b.lot || '—'}</span>
              <span className="num">{n(b.quantity)} {it.unit}</span><span className="num muted">{b.expiry_date ?? t('invNoExpiry')}</span></li>)}</ul>
          </Card>
          {(it.used_by?.length ?? 0) > 0 && <Card icon="chart" title={t('invUsedBy')}><ul className="kw-list">{it.used_by!.map((u) => <li key={u.procedure_id}>{u.procedure} · <span className="num">{n(u.quantity)}</span></li>)}</ul></Card>}
          <Card icon="activity" title={t('invMoves')} empty={it.moves?.length ? false : t('wsNothing')}>
            <ul className="kw-list">{it.moves?.map((m, i) => <li key={i} className="small"><span className="num muted">{localDay(m.at, me.timezone)}</span> · {t(`mv_${m.kind}` as TextKey)}
              <span className="num"> {Number(m.quantity) > 0 ? '+' : ''}{n(m.quantity)}</span>{Number(m.shortage) > 0 && <span className="badge inv-shortage"> {t('inv_shortage')} {n(m.shortage)}</span>}
              {m.reason && <> · {m.reason}</>} <span className="muted">· {m.by}</span></li>)}</ul>
          </Card>
        </div>
      )}
    </SidePanel>
  );
}

type Proc = { id: number; name: string; supplies: { item_id: number; name: string; unit: string; quantity: string }[] };

function Supplies({ me, items }: { me: Me; items: Item[] }) {
  const { t } = useLang();
  const [procs, setProcs] = useState<Proc[]>([]);
  const [edit, setEdit] = useState<Proc | null>(null);
  const [error, setError] = useState('');
  const load = () => api<Proc[]>('stock/procedures').then(setProcs).catch(() => {});
  useEffect(() => { load(); }, []);
  const manage = can(me, 'inventory.manage');
  return (
    <Card icon="chart" title={t('invSupplies')} empty={procs.length ? false : t('invNoProcedures')}>
      <p className="muted small">{t('invSuppliesHint')}</p>
      {error && <p className="alert">{error}</p>}
      <ul className="kw-list">{procs.map((p) => (
        <li key={p.id}>
          <div className="row start"><strong className="grow">{p.name}</strong>
            <span className="small">{p.supplies.map((s) => `${s.name} × ${n(s.quantity)}`).join('، ') || <span className="muted">{t('invNoSupplies')}</span>}</span>
            {manage && <button className="btn small ghost" onClick={() => setEdit({ ...p, supplies: [...p.supplies] })}>{t('edit')}</button>}</div>
          {edit?.id === p.id && (
            <div className="inv-form">
              {edit.supplies.map((s, i) => (
                <div key={i} className="row start">
                  <select value={s.item_id} onChange={(e) => { const c = [...edit.supplies]; c[i] = { ...s, item_id: Number(e.target.value) }; setEdit({ ...edit, supplies: c }); }}>
                    {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select>
                  <input className="num short" inputMode="decimal" value={s.quantity} onChange={(e) => { const c = [...edit.supplies]; c[i] = { ...s, quantity: e.target.value }; setEdit({ ...edit, supplies: c }); }} />
                  <button className="btn small ghost" onClick={() => setEdit({ ...edit, supplies: edit.supplies.filter((_, j) => j !== i) })}>✕</button>
                </div>))}
              <div className="row start">
                {items.length > 0 && <button className="btn small ghost" onClick={() => setEdit({ ...edit, supplies: [...edit.supplies, { item_id: items[0].id, name: '', unit: '', quantity: '1' }] })}>+ {t('invAddSupply')}</button>}
                <button className="btn small primary" onClick={async () => {
                  setError('');
                  try { await api(`stock/procedures/${p.id}`, { supplies: edit.supplies.map((s) => ({ item_id: s.item_id, quantity: s.quantity })) }); setEdit(null); load(); }
                  catch (e) { setError(errorMessage(t, e)); }
                }}>{t('save')}</button>
              </div>
            </div>
          )}
        </li>
      ))}</ul>
    </Card>
  );
}
