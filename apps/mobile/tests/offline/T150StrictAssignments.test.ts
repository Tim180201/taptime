import { expect, it, vi } from 'vitest';
import { OfflineLifecycleClient } from '../../src/offline/OfflineLifecycleClient';
import { presentOutcome } from '../../src/scan/presentOutcome';

it('understands the negotiated review decision and still rejects other unknown reasons', async () => {
  const workEventId='00000000-0000-4000-8000-000000000001',receiptId='00000000-0000-4000-8000-000000000002';
  const decision = { status:'escalation_required',reason:'target_not_assigned' };
  const post = vi.fn(async () => ({status:'response' as const,statusCode:200,contentType:'application/json',
    body:JSON.stringify({status:'synchronized',archiveStatus:'archive_pending',idempotentRetry:false,
      workEventId,receiptId,deviceSequence:1,decision})}));
  const client = new OfflineLifecycleClient(new URL('https://example.invalid'),{ post });
  const ingest = () => client.ingest({ workEvent:{id:workEventId},receipt:{id:receiptId},deviceSequence:1 } as never);
  expect(await ingest()).toMatchObject({ status:'synchronized',decision });
  decision.reason='unknown_reason';
  expect(await ingest()).toEqual({status:'permanent_failure',reason:'invalid_response'});
});
it('shows a saved review without disclosing a name', () => {
  expect(presentOutcome('target_not_assigned')).toMatchObject({tone:'warning',message:expect.stringMatching(/nicht zugeordnet.*prüft/)});
});

it('does not project a hidden card as a successful start without a network', async () => {
  const { projectOwnTime } = await import('../../src/work/ProvisionalOwnTime');
  const { TapMomentPresenter } = await import('../../src/screens/tapMoment');
  const owner = {organizationId:'org',userId:'person',membershipId:'member'};
  const at = new Date().toISOString();
  const event = {id:'event',organizationId:'org',triggeredBy:'person',occurredAt:at,
    target:{targetType:'customer',targetId:'assignment'},assignmentId:'assignment',nfcTagId:'tag',
    trigger:{type:'nfc',assignmentId:'assignment',nfcTagId:'tag'}};
  const display = projectOwnTime({activeTimeId:null,target:null,startedAt:null,breakStartedAt:null,confirmedAt:at},owner,
    [{sequence:1,displayName:'Karte zur Prüfung',event:event as never}]);
  expect(display.activeRecord).toBeNull();
  const presenter = new TapMomentPresenter();
  presenter.appended(event.id, 'Karte zur Prüfung');
  presenter.projected(event.id,display,true);
  expect(presenter.view.getState().moment).toMatchObject({tone:'warning',message:expect.stringMatching(/nicht zugeordnet/)});
  presenter.reset();
  presenter.appended(event.id, 'Karte zur Prüfung', false, undefined, 'target_not_assigned');
  presenter.projected(event.id,{...display,known:false,decisions:new Map()},true);
  expect(presenter.view.getState().moment?.outcome).toBe('target_not_assigned');
  presenter.reset();
});

it('T150 marks a review in the transfer indicator',async()=>{
  const {syncIndicator}=await import('../../src/navigation/presentation');
  expect(syncIndicator({status:'ready',outcome:{status:'target_not_assigned'}})).toMatchObject({
    kind:'review',label:expect.stringMatching(/Verwaltung geprüft/)});
});
it('T150 plays the review feedback',async()=>{
  const {feedbackKindForOutcome}=await import('../../src/feedback/ScanFeedbackCoordinator');
  expect(feedbackKindForOutcome({status:'target_not_assigned'})).toBe('pending_confirmation');
});
it('T150 manual feedback explains the review',async()=>{
  const {manualCaptureOutcome}=await import('../../src/work/manualCaptureFeedback');
  expect(manualCaptureOutcome('target_not_assigned')).toMatch(/nicht zugeordnet.*geprüft/);
});
