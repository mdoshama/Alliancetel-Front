import { describe, expect, it } from 'vitest';
import { PenaltyRule } from './models';
import { addMinutes, lateMinutes, latePenalty, money, onTimeRate, penaltiesCsv, ruleSummary, shiftMonth, statValue, worstFirst } from './late-penalty';

const rule = (over: Partial<PenaltyRule> = {}): PenaltyRule => ({
  enabled: true, ratePerMinute: 0.5, graceMinutes: 10, maxPerDay: null, managersExempt: false, traineesExempt: false,
  updatedBy: null, updatedAt: null, ...over,
});

describe('late penalty', () => {
  it('counts minutes from opening once past the grace period', () => {
    expect(lateMinutes('10:00:00', '10:10', 10)).toBe(0);
    expect(lateMinutes('10:00:00', '10:14', 10)).toBe(14);
    expect(lateMinutes('10:00:00', '09:50', 10)).toBe(0);
    expect(lateMinutes(null, '10:14', 10)).toBe(0);
  });

  it('charges per minute, up to the most per day, and leaves out the people the rule leaves out', () => {
    expect(latePenalty(14, rule())).toBe(7);
    expect(latePenalty(100, rule({ maxPerDay: 20 }))).toBe(20);
    expect(latePenalty(14, rule({ enabled: false }))).toBeNull();
    expect(latePenalty(0, rule())).toBeNull();
    expect(latePenalty(14, rule({ managersExempt: true }), { role: 'MANAGER', trainee: false })).toBeNull();
    expect(latePenalty(14, rule({ traineesExempt: true }), { role: 'EMPLOYEE', trainee: true })).toBeNull();
    expect(latePenalty(14, rule({ traineesExempt: true }), { role: 'EMPLOYEE', trainee: false })).toBe(7);
  });

  it('adds minutes to a time and writes money and the rule plainly', () => {
    expect(addMinutes('10:00:00', 15)).toBe('10:15');
    expect(addMinutes('23:50', 30)).toBe('23:59');
    expect(money(7.5)).toBe('$7.50');
    expect(ruleSummary(rule({ maxPerDay: 20 }))).toBe('$0.50 per minute · after 10 min · up to $20.00 a day');
    expect(ruleSummary(rule({ enabled: false }))).toBe('No penalty');
  });

  it('writes the month for payroll as a CSV with a total line', () => {
    const csv = penaltiesCsv([
      { employeeId: 1, name: 'Lopez, Ana', employeeCode: 'NT1', areaName: 'LA', lateDays: 2, minutes: 30, total: 15, waived: 5 },
      { employeeId: 2, name: 'Ben Cruz', employeeCode: 'NT2', areaName: null, lateDays: 1, minutes: 12, total: 6, waived: 0 },
    ]);
    expect(csv.split('\n')).toEqual([
      'Name,NTID,Area,Late days,Minutes late,Excused,Penalty',
      '"Lopez, Ana",NT1,LA,2,30,5.00,15.00',
      'Ben Cruz,NT2,,1,12,0.00,6.00',
      'Total,,,3,42,5.00,21.00',
      '',
    ]);
  });

  it('reads the statistics by share on time, late days, minutes or penalty, worst first', () => {
    const g = (name: string, clockIns: number, late: number, minutes: number, total: number) =>
      ({ id: 1, name, sub: null, clockIns, late, minutes, total });
    const list = [g('Ana', 20, 2, 30, 30), g('Ben', 10, 5, 20, 20), g('Cy', 4, 0, 0, 0)];
    expect(list.map(onTimeRate)).toEqual([90, 50, 100]);
    expect(onTimeRate({ clockIns: 0, late: 0 })).toBe(100);
    expect(statValue(list[0], 'minutes')).toBe(30);
    expect(worstFirst(list, 'ontime').map((x) => x.name)).toEqual(['Ben', 'Ana', 'Cy']);
    expect(worstFirst(list, 'total').map((x) => x.name)).toEqual(['Ana', 'Ben', 'Cy']);
    expect(worstFirst(list, 'late').map((x) => x.name)).toEqual(['Ben', 'Ana', 'Cy']);
  });

  it('moves a month back and forth across the year end', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-12', -5)).toBe('2026-07');
  });
});
