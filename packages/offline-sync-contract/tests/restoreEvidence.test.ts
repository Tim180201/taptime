import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { encodeRestoreEvidenceV2, isRestoreEvidenceCommandV2, isOfflineLifecycleEventCommandV4, encodeRestoreEvidenceV1, isRestoreEvidenceCommandV1, type RestoreEvidenceCommandV1 } from '../src/index.js';
const id = '10000000-0000-4000-8000-000000000001';
const base = { organizationId:id,expectedMembershipId:id,leaseId:id,leaseItemId:id,installationBinding:'A'.repeat(43),
  deviceSequence:1,clock:{bootMarker:'boot',monotonicAnchorMilliseconds:1,monotonicDeltaMilliseconds:0,
    wallClockAnchor:'2026-11-11T10:00:00.000Z',clockProofStatus:'verified_same_boot',clockProofVersion:1},
  receipt:{id,attemptNumber:1} };
const event = {id,occurredAt:'2026-11-11T10:00:00.000Z',target:{targetType:'customer',targetId:id}};
it('retains all installed provenance versions inside an exact recovery envelope', () => {
  for (const evidence of [
    {...base,provenanceVersion:1,workEvent:{...event,assignmentId:id,nfcTagId:id}},
    {...base,provenanceVersion:2,workEvent:{...event,trigger:{type:'manual'}}},
    {...base,provenanceVersion:3,workEvent:{id,occurredAt:event.occurredAt,subject:{type:'break'},trigger:{type:'manual'}}},
  ]) for (const localState of ['pending','confirmed']) {
    const envelope = {contractVersion:1,operationId:id,localState,evidence};
    expect(isRestoreEvidenceCommandV1(envelope)).toBe(true);
    for (const invalid of [ {...envelope,contractVersion:2},{...envelope,localState:'unknown'},
      {...envelope,operationId:''},{...envelope,extra:1},{...envelope,evidence:{...evidence,extra:1}},
      {...envelope,evidence:{...evidence,clock:{...base.clock,bootMarker:''}}},
      {...envelope,evidence:{...evidence,workEvent:{...evidence.workEvent,occurredAt:'2026-02-30T10:00:00.000Z'}}},
    ]) expect(isRestoreEvidenceCommandV1(invalid)).toBe(false);
    const digest = (value: unknown) => createHash('sha256').update(encodeRestoreEvidenceV1(value as RestoreEvidenceCommandV1)).digest('hex');
    expect(digest(envelope)).toBe(digest(Object.fromEntries(Object.entries(envelope).reverse())));
    expect(digest(envelope)).not.toBe(digest({...envelope,localState:localState==='pending'?'confirmed':'pending'}));
    expect(digest(envelope)).not.toBe(digest({...envelope,evidence:{...evidence,receipt:{...base.receipt,id:'20000000-0000-4000-8000-000000000002'}}}));
  }
});

it('binds proof only to a complete NFC receipt in the recovery digest', () => {
  const sunProof = {k:1,e:'AB'.repeat(16),c:'CD'.repeat(8)};
  const workEvent = {...event,subject:{type:'work'},trigger:{type:'nfc',assignmentId:id,nfcTagId:id}};
  const evidence = {...base,provenanceVersion:3,workEvent,sunProof};
  const envelope = {contractVersion:1,operationId:id,localState:'pending',evidence};
  if (!isRestoreEvidenceCommandV1(envelope)) throw new Error('Rejected NFC receipt');
  const bytes = encodeRestoreEvidenceV1(envelope);
  for (const changed of [{...sunProof,c:'FF'.repeat(8)},{...sunProof,e:'FF'.repeat(16)},{...sunProof,k:2}]) {
    const other = {...envelope,evidence:{...evidence,sunProof:changed}};
    if (!isRestoreEvidenceCommandV1(other)) throw new Error('Rejected NFC receipt');
    expect(encodeRestoreEvidenceV1(other)).not.toEqual(bytes);
  }
  for (const bad of [{...evidence,extra:true},{...evidence,provenanceVersion:4},
    {...evidence,sunProof:{...sunProof,k:'1'}},{...evidence,workEvent:{...workEvent,trigger:{type:'manual'}}}]) {
    expect(isRestoreEvidenceCommandV1({...envelope,evidence:bad})).toBe(false);
  }
});

it('binds both explicit manual work modes in canonical recovery bytes', () => {
  const vectors = {
    "onsite": "a5d551953c188efcec485b1293e9d13a3d5522164193db071c621f1d82456436",
    "online": "8977817982d8cf51cd56a8e2ec0d91b17decb31cf33e1a000526f045e7720aba"
};
  for (const [workMode, digest] of Object.entries(vectors)) {
    const workEvent = {...event,subject:{type:'work'},trigger:{type:'manual'},workMode};
    const evidence = {...base,provenanceVersion:4,workEvent};
    const command = {contractVersion:2,operationId:id,localState:'pending',evidence};
    if (!isRestoreEvidenceCommandV2(command)) throw new Error('Valid version 2 vector rejected');
    expect(createHash('sha256').update(encodeRestoreEvidenceV2(command)).digest('hex')).toBe(digest);
    expect(isRestoreEvidenceCommandV1(command)).toBe(false);
    for (const changes of [{workMode:'elsewhere'},{subject:{type:'break'}},{trigger:{type:'nfc',assignmentId:id,nfcTagId:id}}]) {
      expect(isOfflineLifecycleEventCommandV4({...evidence,workEvent:{...workEvent,...changes}})).toBe(false);
    }
  }
});
