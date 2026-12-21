import {useEffect,useState} from 'react';
import {businessDay} from '@taptime/core';
import type {AdminWebCapability} from './contracts';

// A move touches both payroll periods. The earlier one determines the reason rule.
export function useClosedMonth(context:{today:string;state:{role:string;membershipId?:string};administration:AdminWebCapability},
  period:string,original?:string) {
  const prior=original && businessDay(original).slice(0,7);
  const month=prior && prior<period ? prior : period;
  const {administration,state}=context;
  const [through,setThrough]=useState<string|null>(null);
  const inspect=state.role==='administrator' && month.length===7 && month<context.today.slice(0,7);
  useEffect(()=>{
    if (!inspect || !administration.monthClose) return;
    let active=true;
    void administration.monthClose(month,'query').then(page=>{if(active)setThrough(page?.closedThrough??null);});
    return ()=>{active=false;};
  },[administration,state.membershipId,inspect,month]);
  return inspect && through!==null && month<=through;
}
