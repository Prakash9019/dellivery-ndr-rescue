import { useEffect, useState } from 'react';
import { ROLES } from '../../src/roles';
import { useMe } from './me';
import { pageFor, SECTIONS } from './nav';
import { Avatar, Icon } from './ui';

/** The recovery desk stays one click away while the rest of the shop remains available. */
export function RescueMark() {
  return <svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M9 13l11-6 11 6v13l-11 7-11-7z" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round"/><path d="M9 13l11 7 11-7M20 20v13M14 10l11 7" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round"/></svg>;
}

export function Side({ address, rail, open, onFold, onPick }: { address: string; rail: boolean; open: boolean; onFold: () => void; onPick: () => void }) {
  const { actor, can, needsOps } = useMe();
  const current = pageFor(address);
  const [expanded, setExpanded] = useState<string[]>(['deliveries', 'rules'].includes(current.path) ? [] : [current.section.id, current.path]);
  useEffect(() => {
    if (!['deliveries', 'rules'].includes(current.path)) setExpanded((old) => old.includes(current.section.id) ? old : [...old, current.section.id]);
  }, [current.section.id, current.path]);
  const toggle = (id: string) => setExpanded((old) => old.includes(id) ? old.filter((one) => one !== id) : [...old, id]);
  const link = (path: string, label: string, icon: 'truck' | 'rules') => (
    <a className={'rescue-nav-link row' + (current.path === path ? ' selected' : '')} href={'#/' + path} onClick={onPick} aria-current={current.path === path ? 'page' : undefined} title={rail ? label : undefined}>
      <Icon name={icon}/>{!rail && <span>{label}</span>}{!rail && path === 'deliveries' && needsOps > 0 && <b>{needsOps > 99 ? '99+' : needsOps}</b>}
    </a>
  );
  const sections = SECTIONS.filter((section) => section.id !== 'orders').map((section) => ({ ...section, pages: section.pages.filter(({ needs }) => can('GET', needs)) })).filter(({ pages }) => pages.length);
  const orders = SECTIONS.find(({ id }) => id === 'orders')!;
  const orderPages = orders.pages.filter(({ path, needs }) => !['deliveries', 'rules'].includes(path) && can('GET', needs));
  if (orderPages.length) sections.splice(1, 0, { ...orders, pages: orderPages });
  return (
    <nav className={'side rescue-side ' + (open ? 'is-open' : '')} aria-label="Workspace navigation">
      <div className="rescue-brand">
        <a href="#/deliveries" onClick={onPick} aria-label="Dellivery recovery desk"><span className="rescue-mark"><RescueMark/></span>{!rail && <span><strong>Dellivery</strong><small>Recovery workspace</small></span>}</a>
        <button className="rescue-fold" onClick={onFold} aria-label={open ? 'Close navigation' : rail ? 'Expand navigation' : 'Collapse navigation'}><Icon name="sidebar"/></button>
      </div>
      <div className="rescue-nav-scroll">
        {!rail && <p className="rescue-nav-caption">Recovery desk</p>}
        {can('GET', '/shipments') && link('deliveries', 'Delivery queue', 'truck')}
        {can('GET', '/brands') && link('rules', 'Agent rules', 'rules')}
        {!rail && <p className="rescue-nav-caption secondary">Shop workspace</p>}
        {sections.map((section) => {
          const active = current.section.id === section.id && !['deliveries', 'rules'].includes(current.path);
          const isOpen = expanded.includes(section.id);
          return <div className={'rescue-nav-group ' + (active ? 'here' : '')} key={section.id}>
            {rail ? <a className="rescue-nav-link row" href={'#/' + section.pages[0].path} title={section.label} onClick={onPick}><Icon name={section.icon}/></a> :
              <><button className={'rescue-nav-link row ' + (active ? 'group-active' : '')} onClick={() => toggle(section.id)} aria-expanded={isOpen}><Icon name={section.icon}/><span>{section.label}</span><Icon name={isOpen ? 'down' : 'right'}/></button>
              {isOpen && <div className="rescue-subtree">{section.pages.map((page) => <a href={'#/' + page.path} key={page.path} onClick={onPick} aria-current={current.path === page.path ? 'page' : undefined}>{page.label}</a>)}</div>}</>}
          </div>;
        })}
      </div>
      <div className="rescue-side-foot">
        <a className="rescue-nav-link" href="/" target="_blank" rel="noopener" title="Open shop"><Icon name="shop"/>{!rail && <span>Open shop</span>}</a>
        <div className="rescue-person"><Avatar name={actor.name}/>{!rail && <span><strong>{actor.name}</strong><small>{ROLES[actor.role].name}</small></span>}</div>
      </div>
    </nav>
  );
}
