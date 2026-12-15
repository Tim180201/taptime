import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TapMomentPresenter } from '../../src/screens/tapMoment';
import { ScanFeedbackCoordinator } from '../../src/feedback/ScanFeedbackCoordinator';
import { canSendNow, indicatorTone, syncIndicator } from '../../src/navigation/presentation';
import type { ProductScanCapability, ProductScanState } from '../../src/scan/contracts';
import { EMPTY_OWN_TIME_DISPLAY, type OwnTimeDisplay } from '../../src/work/ProvisionalOwnTime';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function saved(presenter: TapMomentPresenter, id:string, display:OwnTimeDisplay, name:string,
  offline:boolean, stopAfterBreak=false, continuedFrom?:string) {
  presenter.appended(id,name,stopAfterBreak,continuedFrom);
  presenter.projected(id,display,offline);
}

function harness() {
  const presenter = new TapMomentPresenter();
  const scan: ProductScanCapability = {presentation:presenter.view,getState:()=>({status:'ready',outcome:null}),
    subscribe:()=>()=>{},scan:vi.fn(),cancel:vi.fn(),retry:vi.fn()};
  const perform = vi.fn(async () => {});
  const announce = vi.fn();
  const feedback = new ScanFeedbackCoordinator(scan, {perform}, announce);
  feedback.start();
  const state = presenter.view.getState;
  const moments = new Set<object>();
  presenter.view.subscribe(() => {
    const {moment} = state();
    if (moment) moments.add(moment);
  });
  return {presenter, state, perform, announce, moments};
}
const projected = (id: string, outcome: 'time_entry_started'|'break_started'|'break_stopped'|'time_entry_stopped'): OwnTimeDisplay =>
  ({...EMPTY_OWN_TIME_DISPLAY, known:true, pending:true, decisions:new Map([[id,outcome]])});

describe('T-172 one decision, one confirmation', () => {
  it.each(['fast','slow','offline','late rejection','late review'] as const)('%s, one moment, one vibration and one announcement', mode => {
    const {presenter,state,perform,announce,moments} = harness();
    presenter.network(mode !== 'offline');
    saved(presenter,'one',projected('one','time_entry_started'),'Werkstatt',false);
    presenter.decide('other','time_entry_stopped');
    if (mode !== 'offline') {
      expect(state().recognized).toBe(true);
      vi.advanceTimersByTime(1499);
      expect(perform).not.toHaveBeenCalled();
      expect(state().moment).toBeNull();
      if (mode === 'fast') presenter.decide('one','time_entry_started');
      else vi.advanceTimersByTime(1);
    }
    const original = state().moment;
    expect(original).toMatchObject({title:'Zeit läuft',message:'Werkstatt',tone:'success'});
    vi.advanceTimersByTime(500);
    const outcome = mode === 'late rejection' ? 'active_entry_for_other_target_rejected'
      : mode === 'late review' ? 'server_review_pending' : 'time_entry_started';
    presenter.decide('one',outcome);
    expect(state().changed).toBe(mode.startsWith('late'));
    expect(state().moment).toBe(original);
    vi.advanceTimersByTime(1500);
    presenter.decide('one',outcome);
    expect(state().moment).toBeNull();
    expect(moments.size).toBe(1);
    expect(perform).toHaveBeenCalledExactlyOnceWith('work_started');
    expect(announce).toHaveBeenCalledExactlyOnceWith('Zeit läuft · Werkstatt');
  });

  it('uses the fast decision, with no guess from a missing baseline', () => {
    const {presenter,state} = harness();
    saved(presenter,'one',EMPTY_OWN_TIME_DISPLAY,'',false);
    presenter.decide('one','break_started');
    expect(state().moment).toMatchObject({title:'Pause läuft',tone:'success'});
    saved(presenter,'two',EMPTY_OWN_TIME_DISPLAY,'',true);
    expect(state().moment).toMatchObject({title:'Erfasst',tone:'success'});
    presenter.decide('two','time_entry_started');
    expect(state().changed).toBe(false);
  });

  it('ends a paused shift once, shows only the matching server duration, otherwise the projected interval', () => {
    const {presenter,state,perform} = harness();
    const record = {timeRecordId:'entry',source:'canonical',targetType:'customer',targetId:'target',targetDisplayName:'Werkstatt',
      status:'stopped',startedAt:'2026-10-04T06:12:00Z',stoppedAt:'2026-10-04T08:13:00Z',startedVia:'nfc',stoppedVia:'manual',
      breakStartedAt:null,calendar:{asOf:'2026-10-04T08:13:00Z',workDurationSeconds:5400,breakDurationSeconds:1860,breakIntervals:[]}} as const;
    const display = {...projected('two','time_entry_stopped'),records:[record]};
    saved(presenter,'one',projected('one','break_stopped'),'',false,true);
    presenter.decide('one','break_stopped');
    saved(presenter,'two',display,'Werkstatt',false,false,'one');
    presenter.decide('two','time_entry_stopped','entry');
    const page = {activeRecord:null,nextCursor:null,windowStartedAt:record.startedAt,windowEndedAt:record.stoppedAt};
    presenter.calendar({...page,records:[{...record,timeRecordId:'other'}]});
    expect(state().moment).toBeNull();
    presenter.calendar({...page,records:[record]});
    expect(state().moment).toMatchObject({title:'Zeit beendet',message:'1:30 h'});
    expect(perform).toHaveBeenCalledOnce();
    saved(presenter,'two',display,'Werkstatt',true);
    expect(state().moment).toMatchObject({title:'Zeit beendet',message:'08:12 – 10:13'});
  });

  it('does not renew the time budget for a delayed follow-up stop or a slow local read', () => {
    const {presenter,state,perform} = harness();
    presenter.appended('end-break','',true);
    vi.advanceTimersByTime(1500);
    expect(state().moment?.title).toBe('Erfasst');
    presenter.decide('end-break','break_stopped');
    saved(presenter,'stop',projected('stop','time_entry_stopped'),'Ziel',false,false,'end-break');
    presenter.decide('stop','time_entry_stopped');
    vi.advanceTimersByTime(2000);
    expect(perform).toHaveBeenCalledOnce();
    presenter.appended('next','Ziel');
    vi.advanceTimersByTime(1500);
    presenter.projected('next',projected('next','time_entry_started'),true);
    expect(state().moment?.title).toBe('Erfasst');
    expect(perform).toHaveBeenCalledTimes(2);
  });

  it('matches only the current projection, calendar and decision and never calls quarantine a review', () => {
    const {presenter,state,announce} = harness();
    presenter.appended('current','Ort');
    presenter.projected('stale',projected('stale','time_entry_started'),true);
    presenter.notTransferred('other');
    expect(announce).not.toHaveBeenCalled();
    presenter.notTransferred('current');
    expect(state().moment).toMatchObject({title:'Erfassung nicht übertragen',tone:'warning'});
    presenter.decide('current','server_review_pending');
    expect(announce).toHaveBeenCalledOnce();
    presenter.appended('next','Ort');
    presenter.decide('next','time_entry_stopped','match');
    presenter.decide('next','time_entry_started');
    expect(state().moment).toBeNull();
    vi.advanceTimersByTime(1500);
    expect(state().moment?.title).toBe('Zeit beendet');
  });

  it('does not cover a new scan with an earlier success',() => {
    const {presenter,state} = harness();
    saved(presenter,'one',EMPTY_OWN_TIME_DISPLAY,'',true);
    expect(state().moment?.title).toBe('Erfasst');
    presenter.beginScan();
    expect(state().moment).toBeNull();
  });

  it('keeps new events independent and clears all timers and pending text on account change', () => {
    const {presenter,state,perform} = harness();
    saved(presenter,'one',EMPTY_OWN_TIME_DISPLAY,'',false);
    saved(presenter,'two',EMPTY_OWN_TIME_DISPLAY,'',false);
    presenter.decide('two','break_started');
    expect(perform).toHaveBeenCalledTimes(2);
    saved(presenter,'three',EMPTY_OWN_TIME_DISPLAY,'',false);
    presenter.queue(3); presenter.observeArchives(['old']); presenter.reset();
    presenter.decide('three','time_entry_started');
    expect(vi.getTimerCount()).toBe(0);
    expect(state()).toMatchObject({moment:null,changed:false,waiting:null});
    expect(perform).toHaveBeenCalledTimes(2);
  });
});

describe('T-172 transfer clock', () => {
  const waiting = {status:'saved_locally', queueCount:1} as const;
  const ready = {status:'ready',outcome:null} as const;
  it('measures a continuous backlog, starts again on foreground and cancels on empty', () => {
    const {presenter,state} = harness();
    const tone = () => indicatorTone(syncIndicator(waiting,null,state()));
    presenter.queue(1);
    vi.advanceTimersByTime(9900);
    expect(tone()).toBe('textMuted');
    presenter.queue(2);
    vi.advanceTimersByTime(100);
    expect(tone()).toBe('notice');
    presenter.foreground();
    vi.advanceTimersByTime(9999);
    expect(tone()).toBe('textMuted');
    vi.advanceTimersByTime(1);
    expect(tone()).toBe('notice');
    presenter.queue(0); presenter.queue(1);
    expect(tone()).toBe('textMuted');
    presenter.queue(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('ages each accepted receipt from first observation, across foreground changes', () => {
    const {presenter,state} = harness();
    const tone = () => indicatorTone(syncIndicator(ready,null,state()));
    presenter.observeArchives(['a']);
    vi.advanceTimersByTime(899_000);
    presenter.observeArchives(['a','b']);
    presenter.foreground();
    expect(tone()).toBe('success');
    vi.advanceTimersByTime(1000);
    expect(tone()).toBe('notice');
    presenter.observeArchives(['b']);
    expect(tone()).toBe('success');
    vi.advanceTimersByTime(899_000);
    expect(tone()).toBe('notice');
    presenter.observeArchives([]);
    expect(tone()).toBe('success');
  });
  it('shows review or a divergent decision immediately even during a new scan', () => {
    const {presenter,state} = harness();
    presenter.review(true);
    expect(indicatorTone(syncIndicator({status:'scanning'},null,state()))).toBe('notice');
    presenter.review(false); presenter.divergence();
    expect(indicatorTone(syncIndicator(ready,null,state()))).toBe('notice');
    presenter.view.markRead();
    expect(indicatorTone(syncIndicator(ready,null,state()))).toBe('success');
  });
  it('requires a connected device, a retryable transfer and a real request', () => {
    const {presenter,state} = harness();
    const send = (scan: ProductScanState = waiting) => canSendNow(scan,state());
    presenter.queue(1); presenter.availability(true);
    expect(send()).toBe(false);
    presenter.network(false); expect(send()).toBe(false);
    presenter.network(true); expect(send()).toBe(true);
    for (const status of ['checking','inactive','archive_signout_pending','secure_storage_unavailable'] as const)
      expect(send({status})).toBe(false);
    expect(send({status:'protected_pending',reason:'local_evidence_protected'})).toBe(false);
    expect(send({status:'synchronizing',queueCount:1})).toBe(false);
    expect(send({...waiting,updateRequired:true})).toBe(false);
    expect(send({...waiting,transmissionPaused:true})).toBe(false);
    expect(send({...waiting,transmissionPaused:true,transmissionRetryAvailable:true})).toBe(true);
    presenter.availability(false); expect(send()).toBe(false);
    presenter.availability(true); presenter.observeArchives(['a']);
    vi.advanceTimersByTime(900_000); expect(send()).toBe(false);
    presenter.observeArchives([]); presenter.queue(0); expect(send()).toBe(false);
  });
});
