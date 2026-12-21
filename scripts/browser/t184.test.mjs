import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminScenarios, operatorScenarios } from './scenarios.mjs';
import { measure } from './harness.mjs';

// Exercise the actual rejecting steps with one inconsistent UI state at a time.
// The other steps and the rendered screens are covered separately.
for (const [id, fault, message] of [
  ['month-blocked',{count:1},/Open cases must block closing/],
  ['month-ready',{enabled:false},/Overlaps must allow closing/],
  ['personnel-empty',{value:'P-00123'},/Missing number must be editable/],
  ['personnel-empty',{editable:false},/Missing number must be editable/],
  ['personnel-set',{count:1},/Existing number must be read-only/],
]) {
  test(id+' rejects '+JSON.stringify(fault),async()=>{
    const step=adminScenarios.find(s=>s.id==='t184-'+id).steps.at(-1);
    const ui={
      getByRole:()=>ui,getByText:()=>ui,waitFor:async()=>{},
      count:async()=>fault.count??0,isEnabled:async()=>fault.enabled??true,
      inputValue:async()=>fault.value??'',isEditable:async()=>fault.editable??true,
    };
    await assert.rejects(step(ui),message);
  });
}

test('the strict on scene actually requests the change',async()=>{
  const step=adminScenarios.find(s=>s.id==='t184-strict-on').steps.at(-1);
  let enabled=false;
  const ui={getByRole:()=>ui,getByText:()=>ui,waitFor:async()=>{},click:async()=>{enabled=true;}};
  await step(ui);
  assert.ok(enabled);
});

test('each new scene has a unique name and a terminal check',()=>{
  const ids=new Set();
  for(const s of [...adminScenarios,...operatorScenarios].filter(s=>s.id.startsWith('t184-'))){
    assert.ok(!ids.has(s.id),s.id);
    ids.add(s.id);
    assert.ok(s.wait && s.steps.length,s.id);
  }
  assert.ok(ids.size);
});

// Synthetic rectangles only. Run the geometry callback of measure, without axe or a browser.
test('a short button and a clipped mobile control both fail geometry',async()=>{
  const el={
    tagName:'BUTTON',className:'primary-action',checkVisibility:()=>true,closest:()=>null,
    matches:selector=>selector.startsWith('button,'),
    getBoundingClientRect:()=>({width:100,height:20,left:300,right:400}),
  };
  const doc={documentElement:{scrollWidth:360},querySelector:()=>null,querySelectorAll:()=>[el]};
  const page={evaluate:async fn=>{
    if(typeof fn==='string')return;
    if(page.measured)return {violations:[]};
    page.measured=true;
    const context={document:doc,innerWidth:360,getComputedStyle:()=>({})};
    const saved=Object.getOwnPropertyDescriptors(globalThis);
    try { Object.assign(globalThis,context); return fn(); }
    finally {
      for(const key of Object.keys(context)){
        if(saved[key]) Object.defineProperty(globalThis,key,saved[key]);
        else delete globalThis[key];
      }
    }
  }};
  const {geometry}=await measure(page);
  assert.ok(geometry.some(issue=>issue.includes('outside viewport')));
  assert.ok(geometry.some(issue=>issue.includes('hit height')));
});
