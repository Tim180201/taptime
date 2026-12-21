import { expect, it } from 'vitest';
import { isStrictAssignmentRequest, isStrictAssignmentState } from '../src/index.js';

it('keeps state, command and query distinct and closes the tenant boundary', () => {
  const query = { expectedMembershipId: '00000000-0000-4000-8000-000000000001' };
  const change = { ...query, commandId: '00000000-0000-4000-8000-000000000002', enabled: false };
  expect(isStrictAssignmentRequest(query, false)).toBe(true);
  expect(isStrictAssignmentRequest(change, true)).toBe(true);
  expect(isStrictAssignmentRequest(query, true)).toBe(false);
  expect(isStrictAssignmentRequest(change, false)).toBe(false);
  for (const patch of [{ expectedMembershipId: '' }, { enabled: 1 }, { commandId: null }, { organizationId: query.expectedMembershipId }])
    expect(isStrictAssignmentRequest({ ...change, ...patch }, true)).toBe(false);
  expect(isStrictAssignmentState({ enabled: false, unassignedCount: 0 })).toBe(false);
  const state = { enabled: false, unassignedCount: 0, updateRequiredCount: 0 };
  expect(isStrictAssignmentState(state)).toBe(true);
  for (const patch of [{ enabled: 0 }, { unassignedCount: -1 }, { unassignedCount: 0.1 }, { employee: 'name' }])
    expect(isStrictAssignmentState({ ...state, ...patch })).toBe(false);
});

it('accepts only a complete nonnegative integer for the device count', () => {
  const state = {enabled:false,unassignedCount:0,updateRequiredCount:2};
  expect(isStrictAssignmentState(state)).toBe(true);
  for (const updateRequiredCount of [-1,0.5,'1',null,undefined,Number.MAX_SAFE_INTEGER+1])
    expect(isStrictAssignmentState({...state,updateRequiredCount})).toBe(false);
  expect(isStrictAssignmentState({...state,other:1})).toBe(false);
});
