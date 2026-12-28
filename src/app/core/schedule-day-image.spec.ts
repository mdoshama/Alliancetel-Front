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

  it('lists a big area plainly: managers, employees, floaters, trainees, each in its own color', () => {
    const person = (employeeId: number, employeeName: string, over: object) =>
      ({ employeeId, employeeName, role: 'EMPLOYEE', subAreaId: null, days: [cell({}), cell({})], ...over });
    const big = {
      ...s,
      subAreas: [{ id: 1, name: 'Northside' }, { id: 2, name: 'Southside' }],
      rows: [
        person(1, 'Zed Trainee', { trainee: true, subAreaId: 1 }),
        person(2, 'Yara Floater', {}),
        person(3, 'Bob Southside', { subAreaId: 2 }),
        person(4, 'Mia Manager', { role: 'MANAGER', subAreaId: 2 }),
        person(5, 'Adam Northside', { subAreaId: 1 }),
      ],
    } as unknown as Schedule;
    const m = dayImageModel(big, 0);
    expect(m.people.map((p) => `${p.name}:${p.role}`)).toEqual([
      'Mia Manager:MANAGER', 'Adam Northside:EMPLOYEE', 'Bob Southside:EMPLOYEE', 'Yara Floater:FLOATER', 'Zed Trainee:TRAINEE',
    ]);
    expect(m.people.some((p) => 'group' in p)).toBe(false);
    expect(m.stores[0].team.find((t) => t.name === 'Yara F.')?.role).toBe('FLOATER');
  });

  it('shows at home which store someone is covering in another area, and keeps them off their home store', () => {
    const away = {
      ...s,
      rows: [
        { employeeId: 1, employeeName: 'Zakir Syed', role: 'EMPLOYEE', days: [cell({ lentTo: 'Hollywood · Los Angeles' }), cell({})] },
        { employeeId: 2, employeeName: 'Abdul Aman', role: 'EMPLOYEE', days: [cell({}), cell({})] },
      ],
    } as unknown as Schedule;
    const m = dayImageModel(away, 0);
    expect(m.people.map((p) => `${p.name}:${p.kind}:${p.store}`)).toEqual(['Abdul Aman:WORK:Tennyson', 'Zakir Syed:WORK:Hollywood']);
    expect(m.stores[0].team.map((t) => t.name)).toEqual(['Abdul A.']);
    expect(m.people[1].hours).toBe('Los Angeles');
    // The next day they are back.
    expect(dayImageModel(away, 1).people[1].store).toBe('Tennyson');
  });
});
