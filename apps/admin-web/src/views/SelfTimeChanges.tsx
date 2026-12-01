import {useEffect,useState} from 'react';
import type {SelfTimeChangesPage,TimeChangeSnapshot} from '@taptime/time-review-contract';
import type {AdminWebCapability} from '../contracts';
import {formatZonedDateTime} from '../timeZone';
import {MonthSwitch} from '../MonthSwitch';
import {monthRange} from '../navigation';

function describe(value:TimeChangeSnapshot|null) {
  if (!value) return '–';
  const mode = value.workMode==='online'?' · Online':value.workMode==='onsite'?' · Vor Ort':'';
  return `${value.target}${mode} · ${formatZonedDateTime(value.startedAt)} – ${formatZonedDateTime(value.stoppedAt)}`;
}
export function SelfTimeChanges({administration}:{administration:AdminWebCapability}) {
  const range=monthRange();
  const [month,setMonth]=useState(range.max);
  return <section aria-label="Selbst geändert"><h2>Selbst geändert</h2>
    <MonthSwitch value={month} {...range} onChange={setMonth}/>
    <ChangeRows key={month} month={month} administration={administration}/>
  </section>;
}
function ChangeRows({month,administration}:{month:string;administration:AdminWebCapability}) {
  const [page,setPage]=useState<SelfTimeChangesPage|null>(null);
  const [cursor,setCursor]=useState<SelfTimeChangesPage['nextCursor']>(null);
  const [retry,setRetry]=useState(0),[loading,setLoading]=useState(true),[failed,setFailed]=useState(false);
  useEffect(()=>{
    let current=true;
    setLoading(true); setFailed(false);
    void administration.loadSelfTimeChanges!(month,cursor).then(result=>{
      if (!current) return;
      if (!result) {setFailed(true); return;}
      setPage(previous=>({...result,changes:cursor?[...(previous?.changes??[]),...result.changes]:result.changes}));
    }).catch(()=>{if(current)setFailed(true);}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[administration,month,cursor,retry]);
  return <>{page?.changes.length ? <ul>{page.changes.map(row=><li key={row.id}>
    <strong>{row.person} · {{backfill:'Nachgetragen',correct:'Geändert',void:'Gelöscht'}[row.kind]}</strong>
    <p>Vorher: {describe(row.before)}</p><p>Nachher: {describe(row.after)}</p><small>{formatZonedDateTime(row.at)}</small>
  </li>)}</ul> : !loading && !failed ? <p>Keine eigenen Änderungen in diesem Monat.</p> : null}
    {loading?<p role="status">Änderungen werden geladen …</p>:null}
    {failed?<p role="status">Änderungen konnten nicht geladen werden. <button onClick={()=>setRetry(n=>n+1)}>Erneut laden</button></p>:null}
    {!loading && !failed && page?.nextCursor?<button onClick={()=>setCursor(page.nextCursor)}>Weitere Änderungen laden</button>:null}
  </>;
}
