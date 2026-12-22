import {expect, it} from 'vitest';
import {
  isManageCustomerRequest, isManageCustomerRequestV2,
  isSetCustomerQuotaRequest, isSetCustomerQuotaRequestV2,
} from '../src/index.js';

const base={
  expectedMembershipId:'10000000-0000-4000-8000-000000000001',
  commandId:'10000000-0000-4000-8000-000000000002',
  customerId:'10000000-0000-4000-8000-000000000003',
};

it('requires a positive safe customer version only for the new management route',()=>{
  const legacy={...base,action:'deactivate'};
  const current={...legacy,expectedRowVersion:1};
  expect(isManageCustomerRequest(legacy)).toBe(true);
  expect(isManageCustomerRequest(current)).toBe(false);
  expect(isManageCustomerRequestV2(current)).toBe(true);
  expect(isManageCustomerRequestV2({...current,action:'rename',displayName:'Büro'})).toBe(true);
  for(const invalid of [null,legacy,{...current,role:'administrator'},{...current,action:'rename'}])
    expect(isManageCustomerRequestV2(invalid)).toBe(false);
  for(const expectedRowVersion of [0,-1,'1',1.5,Number.MAX_SAFE_INTEGER+1])
    expect(isManageCustomerRequestV2({...legacy,expectedRowVersion})).toBe(false);
});

it('requires an explicit viewed quota even when setting or clearing the first value',()=>{
  const legacy={...base,minutes:null};
  expect(isSetCustomerQuotaRequest(legacy)).toBe(true);
  for(const expectedMinutes of [null,30,44640]){
    const current={...legacy,expectedMinutes};
    expect(isSetCustomerQuotaRequest(current)).toBe(false);
    expect(isSetCustomerQuotaRequestV2(current)).toBe(true);
    expect(isSetCustomerQuotaRequestV2({...current,role:'administrator'})).toBe(false);
    expect(isSetCustomerQuotaRequestV2({...current,minutes:1})).toBe(false);
  }
  expect(isSetCustomerQuotaRequestV2(null)).toBe(false);
  expect(isSetCustomerQuotaRequestV2(legacy)).toBe(false);
  for(const expectedMinutes of [0,31,44670,'30'])
    expect(isSetCustomerQuotaRequestV2({...legacy,expectedMinutes})).toBe(false);
});
