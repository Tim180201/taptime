import { expect, it } from 'vitest';
import { isMonthlyUsage } from '../src/domain/monthlyUsage';
const months = ['2027-01','2026-12','2026-11','2026-10'].map((month,i)=>({month,people:i}));
const valid = {months,average:2};
it('accepts four consecutive months across the year and an unavailable average',()=>{
  expect(isMonthlyUsage(valid)).toBe(true);
  expect(isMonthlyUsage({...valid,average:null})).toBe(true);
});
it.each([
  null, {...valid,price:0}, {...valid,months:null}, {...valid,months:months.slice(1)},
  {...valid,months:[null,...months.slice(1)]}, {...valid,months:[{month:'2026-13',people:0},...months.slice(1)]},
  {...valid,months:[months[0],...months.slice(0,3)]}, {...valid,months:[months[0],null,...months.slice(2)]},
  {...valid,months:[{...months[0],name:'Test'},...months.slice(1)]},
  ...[-1,0.5,2**53,'2'].map(people=>({...valid,months:[{...months[0],people},...months.slice(1)]})),
  ...[-0.1,1.25,'2',Infinity].map(average=>({...valid,average})),
])('rejects malformed monthly usage %j',value=>expect(isMonthlyUsage(value)).toBe(false));
