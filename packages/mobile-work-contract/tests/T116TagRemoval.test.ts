import {describe,it,expect} from 'vitest';
import {isRemoveNfcTagRequest,isRemoveNfcTagResult,isInspectTagResult,isInspectTagResultV2,isInspectTagResultV3,nfcTagRemovalMessage} from '../src/index.js';
const id='10000000-0000-4000-8000-000000000001';
const request={expectedMembershipId:id,commandId:id,nfcTagId:id,expectedAssignmentId:id};
describe('T116 tag removal and inspect v2',()=>{
 it('requires exactly the four canonical identifiers',()=>{expect(isRemoveNfcTagRequest(request)).toBe(true);for(const key of Object.keys(request))expect(isRemoveNfcTagRequest({...request,[key]:null})).toBe(false);expect(isRemoveNfcTagRequest({...request,reason:'x'})).toBe(false);});
 it('validates removal result and all failures strictly',()=>{expect(isRemoveNfcTagResult({status:'succeeded',removedAt:'2026-10-13T12:00:00.000Z'})).toBe(true);expect(isRemoveNfcTagResult({status:'succeeded'})).toBe(false);expect(isRemoveNfcTagResult({status:'succeeded',removedAt:'invalid'})).toBe(false);for(const status of ['assignment_changed','command_id_conflict','forbidden','unauthorized','invalid_request','unavailable'])expect(isRemoveNfcTagResult({status})).toBe(true);expect(isRemoveNfcTagResult({status:'assignment_in_use'})).toBe(false);expect(nfcTagRemovalMessage({status:'command_id_conflict'})).toBe('Dieser Vorgang wurde bereits mit anderen Angaben verwendet. Bitte die Liste aktualisieren.');});
 it('leaves v1 exact and prevents identifiers on unassigned v2 responses',()=>{const v1={status:'succeeded',assignment:'customer',customerName:'Kunde',locationName:null};expect(isInspectTagResult(v1)).toBe(true);expect(isInspectTagResult({...v1,nfcTagId:id,activeAssignmentId:id})).toBe(false);expect(isInspectTagResultV2({...v1,nfcTagId:id,activeAssignmentId:id})).toBe(true);expect(isInspectTagResultV2(v1)).toBe(false);const empty={status:'succeeded',assignment:'unassigned',customerName:null,locationName:null,nfcTagId:null,activeAssignmentId:null};expect(isInspectTagResultV2(empty)).toBe(true);expect(isInspectTagResultV2({...empty,nfcTagId:id})).toBe(false);expect(isInspectTagResultV2({...v1,nfcTagId:id,activeAssignmentId:null})).toBe(false);});
});

it('accepts only exact setup inspection results with consistent card kind and identifiers', () => {
  const empty = {status:'succeeded',cardKind:null,nfcTagId:null,activeAssignmentId:null};
  expect(isInspectTagResultV3(empty)).toBe(true);
  for (const cardKind of ['uid','sun']) {
    const known = {...empty,cardKind,nfcTagId:id};
    expect(isInspectTagResultV3(known)).toBe(true);
    expect(isInspectTagResultV3({...known,activeAssignmentId:id})).toBe(true);
    expect(isInspectTagResultV3({...known,nfcTagId:'invalid'})).toBe(false);
    expect(isInspectTagResultV3({...known,activeAssignmentId:'invalid'})).toBe(false);
    expect(isInspectTagResultV3({...known,extra:true})).toBe(false);
  }
  for (const result of [null, [], 0, {status:['forbidden']}, {...empty,nfcTagId:id}, {...empty,activeAssignmentId:id},
    {...empty,cardKind:'sun'}, {...empty,cardKind:'other',nfcTagId:id}, {...empty,status:'forbidden'}, {status:'other'}]) {
    expect(isInspectTagResultV3(result)).toBe(false);
  }
  expect(isInspectTagResultV3({status:'forbidden'})).toBe(true);
});
