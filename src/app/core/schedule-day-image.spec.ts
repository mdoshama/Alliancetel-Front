import { describe, expect, it } from 'vitest';
import { DayCell, Schedule } from './models';
import { dayImageModel, dayImageName } from './schedule-day-image';

const cell = (over: Partial<DayCell>): DayCell =>
  ({ type: 'WORK', storeId: 1, storeName: 'Tennyson', storeColor: '#2563EB', opensAt: '09:00:00', closesAt: '20:00:00', ...over }) as DayCell;
const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
const s = {
  areaName: 'San Francisco', weekStart: '2026-11-30', status: 'DRAFT',
  dates: ['2026-11-30', '2026-12-01'],
  stores: [
    { id: 1, name: 'Tennyson', code: 'TN', color: '#2563EB', hours: week.map((day) => ({ day, opensAt: '09:00:00', closesAt: '20:00:00', closed: false })) },
    { id: 2, name: 'Davis', code: 'DA', color: '#991B1B', hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: day === 'TUESDAY' })) },
  ],
  rows: [
    { employeeName: 'Zakir Syed', role: 'EMPLOYEE', days: [cell({ storeId: 2, storeName: 'Davis' }), cell({})] },
    { employeeName: 'Abdul Aman', role: 'EMPLOYEE', days: [cell({ type: 'REQUESTED_OFF', storeId: null }), cell({})] },
    { employeeName: 'New Person', role: 'EMPLOYEE', trainee: true, days: [cell({ type: 'UNSET', storeId: null }), cell({})] },
    { employeeName: 'Rahman Shaik', role: 'MANAGER', days: [cell({}), cell({ type: 'OFF', storeId: null })] },
  ],
} as unknown as Schedule;

describe('schedule day image', () => {
  it('names the file after the area and the day', () => {
    expect(dayImageName(s, 0)).toBe('AllianceTel-San-Francisco-2026-11-30-Mon.png');
  });

  it('lists one day only: managers first, then A to Z, trainees last, with store and hours or OFF', () => {
    const m = dayImageModel(s, 0);
    expect(m.head).toEqual(['MON', 'NOV 30']);
    expect(m.people.map((p) => `${p.name}:${p.kind}:${p.store}`)).toEqual([
      'Rahman Shaik:WORK:Tennyson', 'Abdul Aman:OFF:', 'Zakir Syed:WORK:Davis', 'New Person:UNSET:',
    ]);
    expect(m.people[0].hours).toBe('9am – 8pm');
    expect(m.stores[0].team).toEqual([{ name: 'Rahman S.', role: 'MANAGER' }]);
    expect(m.stores[1].team.map((t) => t.name)).toEqual(['Zakir S.']);
  });

  it('shows a closed store as closed, with nobody on it', () => {
    const m = dayImageModel(s, 1);
    expect(m.stores[1]).toMatchObject({ closed: true, hours: 'Closed', team: [] });
    expect(m.stores[0].team.map((t) => t.name)).toEqual(['Abdul A.', 'Zakir S.', 'New P.']);
  });
});
