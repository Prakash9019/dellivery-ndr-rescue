/** Failed deliveries of every brand, with the agent's chats. A person can take over at any time. */

import { useEffect, useRef, useState } from 'react';
import { PHRASES } from '../../src/replies';
import type { Language } from '../../src/understand';
import { api, useLive } from './api';
import { Switch, Timeline } from './kit';
import { useMe } from './me';
import { Badge, Do, go, Icon, Loading, PageTitle, rupees, Tabs, toast, when } from './ui';

interface Metrics {
  shipments: number; contacted: number; resolved: number; needsOps: number; rescued: number; medianMs: number | null;
  costPerRescue: number | null; importing: boolean; brands: string[]; reasons: string[];
  delivered: number; returned: number; awaitingDelivery: number; costPerDelivered: number | null;
}
interface Row { awb: string; brand: string; reason: string; name: string; city: string; id: string | null; status: string | null; controller: string; rescued: number; last_message: string | null }
interface List { rows: Row[]; total: number; pageSize: number }
interface Detail {
  event: { awb: string; brand: string; reason_code: string; courier_remark: string; cod_amount: number; items: { name: string }[]; customer: { name: string; phone: string }; address: { line1: string; city: string; pincode: string } };
  conversation: { id: string; status: string; language: string; controller: string; rescued: number } | null;
  messages: { sender: string; text: string; at: number }[];
  timeline: { at: number; kind: string; detail: string }[];
}

const STATUS: Record<string, string> = { open: 'Chatting', rescued: 'Rescued', cancelled: 'Cancelled', closed: 'Closed', opted_out: 'Opted out', needs_ops: 'Needs a person', none: 'Not contacted' };
/** A chat that ended with an answer: the customer takes the order after all, or cancelled it. */
const stateOf = (chat: { status: string | null; rescued: number } | null) => (chat?.status === 'resolved' ? (chat.rescued ? 'rescued' : 'cancelled') : chat?.status ?? 'none');
const LANGUAGE: Record<Language, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
const SENDER: Record<string, string> = { agent: 'AI agent', customer: 'Customer', ops: 'Your team' };
const VIEWS: [string, string][] = [['', 'All'], ['needs_ops', 'Needs a person'], ['open', 'Chatting'], ['rescued', 'Rescued'], ['closed', 'Closed'], ['waiting', 'Not contacted']];
const CALLS: Record<string, string> = { CALL_STARTED: 'The agent rings the customer', CALL_ANSWERED: 'The customer picked up', CALL_MISSED: 'No answer', CALL_DECLINED: 'The customer declined the call', CALL_ENDED: 'The call ended' };
const EVENTS: Record<string, string> = {
  ...CALLS, CONVERSATION_STARTED: 'The agent wrote to the customer', NOT_CONTACTED: 'No message was sent', REMINDER_SENT: 'The agent sent a reminder',
  CONVERSATION_NEEDS_OPS: 'The chat needs a person', CONVERSATION_RESOLVED: 'The customer has decided', CONVERSATION_CLOSED: 'The agent ended the chat', CONVERSATION_OPTED_OUT: 'The customer asked for no messages', CONVERSATION_OPEN: 'The customer wrote again',
  OPS_TOOK_OVER: 'Your team took over the chat', OPS_HANDED_BACK: 'The agent has the chat again',
  REATTEMPT_SCHEDULED: 'New delivery day agreed', ADDRESS_UPDATED: 'Address corrected', SWITCHED_TO_PREPAID: 'Changed to online payment', RTO_CONFIRMED: 'The customer cancelled', CUSTOMER_OPTED_OUT: 'The courier knows: no more messages',
  TMS_WRITE_PENDING: 'Waiting for the courier to confirm', TMS_WRITE_FAILED: 'The courier did not confirm', TMS_REFUSED: 'The courier refused the change',
};
const words = (code: string) => code.toLowerCase().replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase()).replace(/\b(cod|tms|rto)\b/gi, (word) => word.toUpperCase()).replace(/\bops\b/g, 'team');

function Chat({ awb, onChange }: { awb: string; onChange: () => unknown }) {
  const { data, error, reload } = useLive<Detail>(`ops/shipments/${encodeURIComponent(awb)}`, 5); // Somebody waits here for an answer.
  const [reply, setReply] = useState('');
  const mayChange = useMe().can('POST', '/conversations');
  const thread = useRef<HTMLDivElement>(null);
  const count = data && data.messages.length + data.timeline.length;
  useEffect(() => { if (thread.current) thread.current.scrollTop = thread.current.scrollHeight; }, [count]);
  if (!data || data.event.awb !== awb) return <Loading error={error} />;
  const { event, conversation: chat } = data;
  const act = (path: string, body?: unknown) => async () => { await api(`ops/${path}`, 'POST', body); await Promise.all([reload(), onChange()]); };
  const remind = async () => {
    const { sent } = await api<{ sent: boolean }>(`ops/conversations/${chat!.id}/remind`, 'POST');
    toast(sent ? 'Reminder sent.' : 'Nothing was sent, because this customer already had a reminder. Your team should write now.');
    await Promise.all([reload(), onChange()]);
  };
  const person = mayChange && chat?.controller === 'human' && chat.status !== 'opted_out';
  const withAgent = mayChange && chat?.status === 'open' && !person;
  const story = [
    ...data.messages.map(({ sender, text, at }) => ({ at, sender, text })),
    ...data.timeline.filter(({ kind }) => kind in CALLS).map(({ kind, detail, at }) => ({ at, sender: 'call', text: `${CALLS[kind]}${detail && `, ${detail}`}` })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div className="chat-detail">
      <button className="link back" onClick={() => go('deliveries')}>← Back to the list</button>
      <header>
        <div><p className="rescue-eyebrow">TRACKING · {awb}</p><h1>{event.customer.name}</h1><p>{event.brand} · {event.items.map((item) => item.name).join(', ')} · {rupees(event.cod_amount)}</p></div>
        <Badge kind={stateOf(chat)}>{STATUS[stateOf(chat)]}</Badge>
      </header>
      <p className="why"><Icon name="alert" /><span><b>{words(event.reason_code)}.</b> {event.courier_remark}</span></p>
      <div className="chat-actions">
        {mayChange && !chat && <Do className="main" done="The agent has messaged the customer." action={act(`shipments/${awb}/contact`)}>Start the chat</Do>}
        {mayChange && chat && !person && chat.status !== 'opted_out' && <Do className="main" done="You have the chat now." action={act(`conversations/${chat.id}/takeover`)}>Take over the chat</Do>}
        {person && <Do className="plain" done="The agent has the chat again." action={act(`conversations/${chat.id}/release`)}>Hand back to the agent</Do>}
        {withAgent && <Do className="plain" action={remind}>Send reminder now</Do>}
        {withAgent && <Do className="plain" done="It rings on the customer's chat page. The agent talks when they pick up." action={act(`conversations/${chat.id}/call`)}><Icon name="call" />Call the customer</Do>}
        {chat && <a className="plain" href={`/chat#${chat.id}`} target="_blank" rel="noopener">See it as the customer</a>}
      </div>
      <div className="rescue-chat-body"><section className="rescue-thread-area" aria-label="Conversation">
      <h3>Conversation</h3>
      {!story.length && <p className="empty">No conversation has started yet.</p>}
      {story.length > 0 && (
        <div className="thread" ref={thread} role="log" aria-label="Conversation messages" aria-live="polite" tabIndex={0}>
          {story.map(({ sender, text, at }, index) => (sender === 'call'
            ? <p key={index} className="thread-call"><Icon name="call" />{text}<small>{when(at)}</small></p>
            : <div key={index} className={`message ${sender}`}>{text}<small>{SENDER[sender]} · {when(at)}</small></div>))}
        </div>
      )}
      {person && (
        <form className="reply" onSubmit={async (submit) => {
          submit.preventDefault();
          if (!reply.trim()) return;
          try {
            await act(`conversations/${chat.id}/messages`, { text: reply })();
            setReply('');
          } catch (problem) { toast((problem as Error).message, true); }
        }}>
          <input value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Write to the customer" aria-label="Write to the customer" maxLength={1000} /><button className="main">Send</button>
        </form>
      )}
      </section><aside className="rescue-shipment-info" aria-label="Shipment information">
      <details open><summary>Delivery details</summary>
        <dl className="sums"><dt>Tracking number</dt><dd>{awb}</dd><dt>Address</dt><dd>{event.address.line1}, {event.address.city}, {event.address.pincode}</dd><dt>Phone</dt><dd>{event.customer.phone}</dd>{chat && <><dt>Language</dt><dd>{LANGUAGE[chat.language as Language]}</dd></>}</dl>
      </details>
      <details open><summary>Shipment timeline</summary><ol className="history">{data.timeline.map((step, index) => <li key={index}>{EVENTS[step.kind] ?? words(step.kind)}<small>{when(step.at)}{step.detail && ` · ${step.detail}`}</small></li>)}</ol></details>
      </aside></div>
    </div>
  );
}

/** A small route illustration for the recovery workspace. */
function RouteArt() {
  return <svg className="route-art" viewBox="0 0 300 150" fill="none" aria-hidden="true">
    <defs><pattern id="route-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" stroke="currentColor" strokeWidth=".7" opacity=".23"/></pattern></defs>
    <rect width="300" height="150" fill="url(#route-grid)"/>
    <path d="M18 116h65c17 0 19-23 35-23h39c15 0 16-43 34-43h79" stroke="currentColor" strokeWidth="2" strokeDasharray="5 6"/>
    <circle cx="23" cy="116" r="7" fill="currentColor"/><circle cx="266" cy="50" r="9" stroke="currentColor" strokeWidth="2"/><circle cx="266" cy="50" r="3" fill="currentColor"/>
    <g transform="translate(119 33) rotate(-8 28 28)"><path d="M4 15L28 3l24 12v26L28 54 4 41z" fill="#bdebd1" stroke="#214c40" strokeWidth="2"/><path d="M4 15l24 13 24-13M28 28v26M16 9l24 13v9" stroke="#214c40" strokeWidth="2" strokeLinejoin="round"/></g>
  </svg>;
}

export function Deliveries({ awb }: { awb: string }) {
  const mayChange = useMe().can('POST', '/contact-next');
  const [view, setView] = useState('');
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const [brand, setBrand] = useState('');
  const [language, setLanguage] = useState('');
  const [page, setPage] = useState(1);
  const metrics = useLive<Metrics>('ops/metrics');
  const query = new URLSearchParams(Object.entries({ status: view, q, reason, brand, language, page: String(page) }).filter(([, value]) => value));
  const { data, error, reload } = useLive<List>(`ops/shipments?${query}`);
  const m = metrics.data;
  if (!data || !m) return <Loading error={error || metrics.error} />;
  const pick = (set: (value: string) => void) => (value: string) => { set(value); setPage(1); };
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const select = (label: string, value: string, set: (value: string) => void, options: [string, string][]) => (
    <select aria-label={label} value={value} onChange={(event) => pick(set)(event.target.value)}><option value="">{label}</option>{options.map(([one, text]) => <option key={one} value={one}>{text}</option>)}</select>
  );
  const reset = () => { setView(''); setQ(''); setReason(''); setBrand(''); setLanguage(''); setPage(1); };
  if (awb) return <div className="rescue-detail-wrap"><Chat key={awb} awb={awb} onChange={() => Promise.all([reload(), metrics.reload()])} /></div>;
  return <div className="rescue-queue">
    <section className="rescue-hero">
      <div><p className="rescue-eyebrow"><span/> DELIVERY OPERATIONS</p><h1>Delivery recovery</h1><p className="rescue-intro">Track failed deliveries, review customer chats and step in when your team is needed.</p></div>
      <RouteArt/>
    </section>
    <section className="rescue-metrics" aria-label="Recovery metrics">
      {([
        ['Failed deliveries', m.shipments.toLocaleString('en-IN'), m.importing ? 'Import in progress' : 'In the queue', 'box'],
        ['Contacted', m.contacted.toLocaleString('en-IN'), 'Customers reached', 'chat'],
        ['Fixes accepted', m.rescued.toLocaleString('en-IN'), m.contacted ? `${Math.round(m.rescued / m.contacted * 100)}% of contacted` : 'No contacts yet', 'check'],
        ['Needs a person', m.needsOps.toLocaleString('en-IN'), 'Awaiting your team', 'alert'],
      ] as const).map(([label, value, hint, icon], index) => {
        const Card = index >= 2 ? 'button' : 'div';
        return <Card key={label} className={'rescue-metric ' + (index === 3 ? 'attention' : '')} onClick={index >= 2 ? () => pick(setView)(index === 3 ? 'needs_ops' : 'rescued') : undefined}>
        <span className="metric-top"><span>{label}</span><span className="metric-icon"><Icon name={icon}/></span></span><strong>{value}</strong><small>{hint}</small>
      </Card>; })}
    </section>
    <details className="rescue-extra"><summary>Delivery outcomes and costs</summary><div>
      <span><b>{m.delivered} delivered</b><small>{m.returned} returned · {m.awaitingDelivery} awaiting</small></span>
      <span><b>{m.resolved} resolved</b><small>Usual fix time: {m.medianMs === null ? '–' : m.medianMs < 60_000 ? 'Under 1 min' : `${Math.round(m.medianMs / 60_000)} min`}</small></span>
      <span><b>{m.costPerRescue === null ? '–' : `₹${m.costPerRescue.toFixed(3)}`}</b><small>AI cost per accepted fix</small></span>
      <span><b>{m.costPerDelivered === null ? '–' : `₹${m.costPerDelivered.toFixed(3)}`}</b><small>AI cost per delivered</small></span>
    </div></details>
    <section className="rescue-list-panel" aria-label="Delivery queue">
      <header className="rescue-list-head"><div><p className="rescue-eyebrow">WORK QUEUE</p><h2>Delivery queue <span>{data.total.toLocaleString('en-IN')}</span></h2></div>
        {mayChange && <Do className="main" action={async () => { const { contacted } = await api<{ contacted: number }>('ops/contact-next', 'POST'); toast(`Started ${contacted} chats.`); await Promise.all([reload(), metrics.reload()]); }}><Icon name="chat"/> Contact next 20</Do>}
      </header>
      <Tabs label="Chats to show" options={VIEWS} chosen={view} onChoose={pick(setView)} />
      <div className="rescue-filters">
        <label className="search"><Icon name="search" /><input value={q} onChange={(event) => pick(setQ)(event.target.value)} placeholder="Search name or tracking number" aria-label="Search name or tracking number" /></label>
        {select('Any reason', reason, setReason, m.reasons.map((one) => [one, words(one)]))}{select('Any brand', brand, setBrand, m.brands.map((one) => [one, one]))}{select('Any language', language, setLanguage, Object.entries(LANGUAGE))}
        {(q || reason || brand || language || view) && <button className="link" onClick={reset}>Clear filters</button>}
      </div>
      <div className="rescue-table-wrap"><table className="rescue-table"><thead><tr><th>Customer / tracking</th><th>Brand / location</th><th>Failure reason</th><th>Status</th><th><span className="hidden-text">Open</span></th></tr></thead>
        <tbody>{data.rows.map((row) => <tr key={row.awb}><td data-label="Customer"><a href={`#/deliveries/${row.awb}`}><strong>{row.name}</strong><small>{row.awb}</small></a></td><td data-label="Brand"><strong>{row.brand}</strong><small>{row.city}</small></td><td data-label="Reason">{words(row.reason)}</td><td data-label="Status"><Badge kind={stateOf(row)}>{STATUS[stateOf(row)]}</Badge></td><td><a className="rescue-row-open" href={`#/deliveries/${row.awb}`} aria-label={`Open delivery ${row.awb}`}><Icon name="right"/></a></td></tr>)}</tbody>
      </table></div>
      {!data.rows.length && <p className="empty">No deliveries match these filters. <button className="link" onClick={reset}>Clear filters</button></p>}
      <footer className="rescue-pagination"><span>Page {page} of {pages}</span><button className="small" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><button className="small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></footer>
    </section>
  </div>;
}

interface Policy { tone: string; languages: Language[]; allowPrepaid: boolean; allowCancel: boolean; allowAddress: boolean; allowReattempt: boolean; calls: boolean }
const LANGUAGES = Object.keys(LANGUAGE) as Language[];
const USUAL: Policy = { tone: 'formal', languages: LANGUAGES, allowPrepaid: true, allowCancel: true, allowAddress: true, allowReattempt: true, calls: false };
const MAY: [rule: 'allowPrepaid' | 'allowCancel' | 'allowAddress' | 'allowReattempt' | 'calls', label: string, about: string][] = [
  ['allowAddress', 'Correct an address', 'The pincode must be serviceable.'],
  ['allowReattempt', 'Schedule a re-attempt', 'Offer a date and time slot.'],
  ['allowPrepaid', 'Send a link to pay online', 'For customers who had no cash at the door.'],
  ['allowCancel', 'Accept a cancellation', 'If not, a customer who wants to cancel is passed to your team.'],
  ['calls', 'Call when nobody answers the chat', 'It rings on the chat page, and the agent speaks.'],
];

/** The first message in the words that the agent really uses, and what happens after it. */
function Preview({ brand, policy }: { brand: string; policy: Policy }) {
  const [language, setLanguage] = useState<string>('en');
  const shown = policy.languages.find((one) => one === language) ?? policy.languages[0];
  const { hello, opener, askWant, stopHint } = PHRASES[shown];
  const fixes = ['a new day', 'the right address', policy.allowPrepaid && 'an online payment', policy.allowCancel && 'a cancellation'].filter(Boolean);
  return (
    <section className="panel rules-preview">
      <header><h2>What a customer reads</h2><Tabs label="Language" options={policy.languages.map((one) => [one, LANGUAGE[one]])} chosen={shown} onChoose={setLanguage} /></header>
      <div className="thread"><div className="message agent" key={`${shown} ${policy.tone}`}>{policy.tone === 'friendly' && '👋 '}{hello({ name: 'Priya', brand, item: 'White Linen Shirt', amount: 599 })} {opener.unreachable}{'\n'}{askWant}{'\n'}{stopHint}</div></div>
      <h3>What happens then</h3>
      <Timeline items={[
        { id: 'answer', icon: 'chat', tone: 'good', title: 'The customer answers', at: `The agent agrees ${fixes.slice(0, -1).join(', ')} or ${fixes.at(-1)}, and tells the courier.` },
        { id: 'silent', icon: policy.calls ? 'call' : 'bell', title: 'Nobody answers', at: `The agent sends one reminder${policy.calls ? ' and calls' : ''}.` },
        { id: 'team', icon: 'team', tone: 'warn', title: 'Still nothing, or too difficult', at: 'The chat comes to your team, in Tasks.' },
      ]} />
    </section>
  );
}

export function Rules() {
  const mayChange = useMe().can('PUT', '/brands');
  const metrics = useLive<Metrics>('ops/metrics');
  const saved = useLive<Record<string, Partial<Policy>>>('ops/brands');
  const [brand, setBrand] = useState('');
  const [changed, setChanged] = useState<Policy | null>(null);
  if (!metrics.data || !saved.data) return <Loading error={metrics.error || saved.error} />;
  const brands = metrics.data.brands;
  const chosen = brand || (brands.includes('Shopi') ? 'Shopi' : brands[0]);
  if (!chosen) return <p className="empty">Brands appear here after the first failed delivery.</p>;
  const policy: Policy = { ...USUAL, ...saved.data[chosen], ...changed };
  const change = (part: Partial<Policy>) => setChanged({ ...policy, ...part });
  return (
    <>
      <PageTitle title="Agent rules" about="Decide how the AI agent talks for each brand, and what it may offer." />
      <div className="two">
        <section className="panel rules">
          <label>Brand<select value={chosen} onChange={(event) => { setBrand(event.target.value); setChanged(null); }}>{brands.map((one) => <option key={one}>{one}</option>)}</select></label>
          <fieldset disabled={!mayChange}><legend>Tone</legend>{[['formal', 'Formal'], ['friendly', 'Friendly, with a wave']].map(([tone, name]) => <label key={tone}><input type="radio" name="tone" checked={policy.tone === tone} onChange={() => change({ tone })} />{name}</label>)}</fieldset>
          <fieldset disabled={!mayChange}><legend>Languages</legend>{LANGUAGES.map((one) => {
            const on = policy.languages.includes(one);
            return <label key={one}><input type="checkbox" checked={on} disabled={on && policy.languages.length === 1} onChange={() => change({ languages: LANGUAGES.filter((code) => (code === one ? !on : policy.languages.includes(code))) })} />{LANGUAGE[one]}</label>;
          })}</fieldset>
          <div><h3>The agent may</h3><ul className="rows">{MAY.map(([rule, label, about]) => <li key={rule}><span><b>{label}</b><small>{about}</small></span><Switch on={policy[rule]} label={label} onChange={(on) => change({ [rule]: on })} disabled={!mayChange} /></li>)}</ul></div>
          {mayChange && <Do className="main" disabled={!changed} done={`Saved the rules for ${chosen}. New chats use them.`} action={async () => { await api(`ops/brands/${encodeURIComponent(chosen)}`, 'PUT', policy); await saved.reload(); setChanged(null); }}>Save rules</Do>}
        </section>
        <Preview brand={chosen} policy={policy} />
      </div>
    </>
  );
}
