import {useEffect, useRef, useState, type ReactNode} from 'react';
import {shiftMonth} from '@taptime/core';
import type {MonthClosePage, MonthCorrection, TimeChangeSnapshot} from '@taptime/time-review-contract';
import type {AdminWebCapability} from '../contracts';
import {canonicalRoutePath, defaultRoute, monthLabel, type AdminRoute} from '../navigation';
import {formatExactZonedDateTime,formatZonedDateTime} from '../timeZone';
import {navigateFromLink} from '../viewHelpers';
import {DataTable} from '../ui';
import {MobileSheet} from '../MobileSheet';

const hours = (seconds:number) => (seconds/3600).toLocaleString('de-DE',{
  useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:4,
});
function describe(value:TimeChangeSnapshot|null) {
  if (!value) return '–';
  const mode=value.workMode==='online'?' · Online':value.workMode==='onsite'?' · Vor Ort':'';
  return [value.target+mode, formatExactZonedDateTime(value.startedAt)+' – '+formatExactZonedDateTime(value.stoppedAt)].join(' · ');
}
const headers=['Person','Vorher','Nachher','Änderung in Stunden','Geändert von','Zeitpunkt','Grund'];
function cells(c:MonthCorrection) {
  return [c.person,describe(c.before),describe(c.after),hours(c.deltaSeconds),c.actor,formatExactZonedDateTime(c.at),c.reason];
}
export function correctionCsv(changes:readonly MonthCorrection[]) {
  // Neutralize spreadsheet formulas, including after invisible leading whitespace.
  const quoted=(text:string,numeric:boolean)=>{
    const safe=!numeric && /^[\s\u0000-\u0020\uFEFF]*[=+@-]/u.test(text) ? "'"+text : text;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+[headers,...changes.map(cells)]
    .map(row=>row.map((text,i)=>quoted(text,i===3)).join(';')).join('\r\n')+'\r\n';
}
function download(month:string,changes:readonly MonthCorrection[]) {
  const blob=new Blob([correctionCsv(changes)],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  try { link.download='Korrekturen-'+month+'.csv'; link.click(); }
  finally { URL.revokeObjectURL(link.href); }
}

type Props={
  month:string;
  administration:AdminWebCapability;
  refreshKey:unknown;
  navigate:(route:AdminRoute)=>void;
  exportAction:(disabled:boolean,run:(send:()=>Promise<void>)=>void)=>ReactNode;
};

export function MonthClose({month,administration,refreshKey,navigate,exportAction}:Props) {
  const [page,setPage]=useState<MonthClosePage|null>(null);
  const [confirmation,setConfirmation]=useState<{page:MonthClosePage;trigger:HTMLButtonElement}|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const current=useRef(0);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const generation=++current.current;
    setConfirmation(null); setPage(null); setBusy(true); setError('');
    void administration.monthClose!(month,'query').then(result=>{
      if (current.current!==generation) return;
      if (!result) throw new Error();
      setPage(result);
    }).catch(()=>{
      if (current.current===generation) setError('Der Monatsabschluss konnte nicht geladen werden.');
    }).finally(()=>{ if (current.current===generation) setBusy(false); });
    return ()=>{current.current++;};
  },[administration,month,refreshKey,reload]);

  async function run(action:'close'|'export'|'more'|'csv',send?:()=>Promise<void>) {
    if (busy || !page) return;
    const generation=current.current;
    setBusy(true); setError('');
    try {
      if (action==='more'||action==='csv') {
        // A download must recheck authority and include edits made since the
        // displayed page was loaded, even if it previously fit on one page.
        const first=action==='csv' ? await administration.monthClose!(month,'query') : page;
        if (current.current!==generation) return;
        if (!first?.closed) throw new Error();
        let next=first;
        const changes=[...first.changes];
        while (next.nextCursor) {
          const value=await administration.monthClose!(month,'query',next.nextCursor);
          if (current.current!==generation) return;
          if (!value || value.nextCursor?.id===next.nextCursor.id) throw new Error();
          changes.push(...value.changes);
          next=value;
          if (action==='more') break;
        }
        if (action==='csv') download(month,changes);
        else setPage({...next,changes});
        return;
      }
      const fresh=await administration.monthClose!(month,'query');
      if (current.current!==generation) return;
      if (!fresh) throw new Error();
      setPage(fresh);
      if (fresh.overlapVersion!==page.overlapVersion || JSON.stringify(fresh.overlaps)!==JSON.stringify(page.overlaps)) {
        setError('Die Überschneidungen haben sich geändert. Bitte prüfen Sie den Hinweis.'); return;
      }
      if (action==='export') { await send!(); return; }
      if (!fresh.eligible) return;
      const result=page.overlapVersion
        ? await administration.monthClose!(month,'close',null,page.overlapVersion)
        : await administration.monthClose!(month,'close');
      if (current.current!==generation) return;
      if (!result) throw new Error();
      setPage(result);
      if (result.eligible && !result.closed) {
        setError('Der Monat ist noch offen. Die Überschneidungen haben sich geändert. Bitte prüfen Sie die Angaben, bevor Sie erneut auf „Monat abschließen“ klicken.');
      }
    } catch {
      if (current.current===generation) setError(action==='close'
        ? 'Der Abschluss konnte nicht bestätigt werden. Bitte laden Sie den Stand erneut.'
        : 'Die Daten konnten nicht vollständig geladen werden.');
    } finally { if (current.current===generation) setBusy(false); }
  }
  const total=page?.blockers.reduce((sum,b)=>sum+b.count,0)??0;
  const next=page?.closedThrough ? shiftMonth(page.closedThrough,1) : null;
  const labels={running:'Laufende Zeit',review:'Prüffall',recovery:'Wiederaufnahme'};
  return <>
    <section className="month-close" aria-label="Monatsabschluss" aria-busy={busy}>
      <h2>Monatsabschluss</h2>
      {busy && !page && <p role="status">Monat wird geprüft …</p>}
      {error && <p role="alert">{error} <button type="button" className="text-button" onClick={()=>setReload(n=>n+1)}>Erneut laden</button></p>}
      {page?.closed && <p role="status">Abgeschlossen am {formatZonedDateTime(page.closed.at)} von {page.closed.actor} · {hours(page.closed.seconds)} Stunden · {page.closed.people} {page.closed.people===1?'Person':'Personen'}</p>}
      {page && !page.closed && <>
        {!next && <p>Der erste Abschluss gilt auch für alle früheren Monate.</p>}
        {next && month!==next && <p>Als Nächstes können Sie <button className="text-button" onClick={()=>navigate({...defaultRoute('lohnexport',null),month:next})}>{monthLabel(next)}</button> abschließen.</p>}
        {!page.eligible && !total && (!next||next===month) && <p>Der Monat muss vollständig vergangen sein.</p>}
      </>}
      {page && total>0 && <div>
        <strong>{total} {total===1?'offener Fall':'offene Fälle'} {page.closed?'nach dem Abschluss':'vor dem Abschluss'}</strong>
        <ul>{page.blockers.map(b=>{
          const route=b.kind==='running' ? {...defaultRoute('beschaeftigte',null),personId:b.membershipId,month:b.month}
            : {...defaultRoute('pruefungen',null),month:b.month,reviewTarget:{membershipId:b.membershipId,kind:b.kind}};
          return <li key={[b.kind,b.membershipId,b.month].join('/')}>
            <a href={canonicalRoutePath(route)} onClick={e=>navigateFromLink(e,route,navigate)}>
              {b.person} · {b.count} × {labels[b.kind]} · {monthLabel(b.month)}
            </a>
          </li>;
        })}</ul>
      </div>}
      {!!page?.overlaps.length && <p role="status" className="access-notice">
        Überschneidende Zeiten bei {page.overlaps.join(', ')}. {!page.closedThrough && 'Der Hinweis umfasst auch frühere Monate. '}Bitte vor der Abrechnung prüfen. Beide Zeiten zählen mit.
      </p>}
      {page?.eligible && <div><p>Für den ganzen Betrieb. Danach können nur Administratoren Zeiten mit Grund korrigieren. Der Monat bleibt geschlossen.</p>
        <button className="primary-action" type="button" disabled={busy} onClick={event=>setConfirmation({page,trigger:event.currentTarget})}>Monat abschließen</button></div>}
    </section>
    {confirmation && confirmation.page===page && page.month===month &&
      <MobileSheet safeConfirmation trigger={confirmation.trigger} role="alertdialog" className="confirmation"
        label={monthLabel(month)+' abschließen?'} onCancel={()=>setConfirmation(null)}>
        <h2>{monthLabel(month)} abschließen?</h2>
        <p>Der Abschluss gilt für den ganzen Betrieb. Danach können nur Administratoren Zeiten ändern und müssen dafür einen Grund angeben. Der Monat lässt sich nicht wieder öffnen.</p>
        {!page.closedThrough && <p>Der erste Abschluss gilt auch für alle früheren Monate.</p>}
        {page.overlaps.length>0 && <p className="access-notice">Überschneidende Zeiten bei {page.overlaps.join(', ')}. Beide Zeiten zählen mit.</p>}
        <div className="confirmation-actions" data-confirm-actions>
          <button type="button" className="primary-action" data-cancel onClick={()=>setConfirmation(null)}>Abbrechen</button>
          <button type="button" className="warning-action" onClick={()=>{
            setConfirmation(null);
            void run('close');
          }}>Endgültig abschließen</button>
        </div>
      </MobileSheet>}
    {exportAction(!page||busy,send=>void run('export',send))}
    {page?.closed && <section className="month-close" aria-label="Korrekturliste">
      <h2>Korrekturen seit dem Abschluss</h2>
      {page.changes.length===0 ? <p>Keine Korrekturen in diesem Monat.</p> : <>
        <button className="secondary" disabled={busy} onClick={()=>void run('csv')}>Korrekturen als CSV</button>
        <DataTable label="Korrekturen" headers={headers}>
          {page.changes.map(c=><tr key={c.id}>{cells(c).map((text,i)=><td key={headers[i]}>{text}</td>)}</tr>)}
        </DataTable>
        {page.nextCursor && <button className="text-button" disabled={busy} onClick={()=>void run('more')}>Weitere Korrekturen laden</button>}
      </>}
    </section>}
  </>;
}
