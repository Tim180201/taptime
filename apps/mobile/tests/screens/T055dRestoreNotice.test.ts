// @vitest-environment jsdom
import {createElement} from 'react';
import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
vi.mock('react-native',async()=>vi.importActual('react-native-web'));
vi.mock('../../src/design/AppBuildIdentity',()=>({AppBuildIdentity:()=>null}));
const {SynchronizationScreen}=await import('../../src/screens/SynchronizationScreen');
const {OwnTimeScreen}=await import('../../src/screens/OwnTimeScreen');
afterEach(cleanup);
it.each(['Übertragung','Meine Zeiten'])('shows the dated recovery receipt and consequence in %s',surface=>{
  const state={status:'server_review_pending',queueCount:0,additionalRestoreReviews:8,restoreReviews:[{workEventId:'event',occurredAt:'2026-11-29T08:00:00Z'}]};
  const scan={getState:()=>state,subscribe:()=>()=>{}} as never;
  const unavailable={status:'unavailable',message:'Kalender nicht verfügbar'};
  const work={getState:()=>unavailable,subscribe:()=>()=>{},refresh:async()=>{}} as never;
  render(surface==='Übertragung'?createElement(SynchronizationScreen,{scan}):createElement(OwnTimeScreen,{scan,work}));
  expect(screen.getByText(/29\.11\.2026.*Wird nach Wiederherstellung geprüft/)).toBeTruthy();
  expect(screen.getByText(/Solange die Prüfung offen ist/)).toBeTruthy();
  expect(screen.getByText('Die Serverauskunft zählt 8 weitere offene Fälle ohne Einzeldaten mit.')).toBeTruthy();
  expect(screen.queryByRole('button',{name:/Wiederherstellung|Prüfung/})).toBeNull();
});

it('explains that the server page omits an individual row even when all 51 events are visible locally', async()=>{
  const {RestoreReviewNotice} = await import('../../src/screens/RestoreReviewNotice');
  const reviews = Array.from({length:51},(_,i)=>({workEventId:String(i),occurredAt:'2026-11-29T08:00:00.000Z'}));
  render(createElement(RestoreReviewNotice,{reviews,additional:1}));
  expect(screen.getAllByText(/Wird nach Wiederherstellung geprüft/)).toHaveLength(reviews.length);
  expect(screen.getByText('Die Serverauskunft zählt 1 weiteren offenen Fall ohne Einzeldaten mit.')).toBeTruthy();
});
