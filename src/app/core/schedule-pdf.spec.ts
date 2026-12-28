import { describe, expect, it } from 'vitest';
import { DayCell, Schedule } from './models';
import { awayAt, isBlankDay, withGuests } from './schedule-guests';
import { bigAreaRows, buildSchedulePdf, buildSchedulesPdf, mergedPdfName, pdfKind, schedulePdfName, shade, storeDetails, tint, workingVsNeeded } from './schedule-pdf';

const cell = (over: Partial<DayCell>): DayCell =>
  ({
    entryId: 1,
    date: '2026-11-02',
    type: 'WORK',
    storeId: 1,
    storeName: 'Oceanside',
    storeLabel: 'OCN',
    storeColor: '#2563EB',
    autoAssigned: false,
    manuallyEdited: false,
    opensAt: '10:00:00',
    closesAt: '20:00:00',
    storeClosed: false,
    request: null,
    ...over,
  }) as DayCell;

describe('schedule PDF', () => {
  it('names the file after the area and week', () => {
    expect(schedulePdfName({ areaName: 'San Diego', weekStart: '2026-11-02' } as Schedule)).toBe(
      'AllianceTel-San-Diego-2026-11-02.pdf',
    );
  });

  it('marks a draft in the file name', () => {
    expect(schedulePdfName({ areaName: 'San Diego', weekStart: '2026-11-02', status: 'DRAFT' } as Schedule)).toBe(
      'AllianceTel-San-Diego-2026-11-02-DRAFT.pdf',
    );
  });

  it('lists each store with its hours and who works there each day', () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
    const s = {
      dates: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'],
      stores: [
        {
          id: 1,
          name: 'Oceanside',
          code: 'OCN',
          label: 'OCN',
          minStaffPerDay: 2,
          color: '#2563EB',
          address: '123 Mission Ave, Oceanside',
          hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: day === 'SUNDAY' })),
        },
      ],
      rows: [
        { employeeName: 'Aisha Khan', days: [cell({}), cell({ type: 'OFF', storeId: null })] },
        { employeeName: 'Daniel Kim', days: [cell({}), cell({})] },
      ],
    } as unknown as Schedule;
    const [st] = storeDetails(s);
    expect(st.title).toBe('Oceanside (OCN)');
    expect(st.days[0]).toContain('Aisha K.\nDaniel K.');
    expect(st.days[1]).toContain('Daniel K.');
    expect(st.days[1]).not.toContain('Aisha');
    expect(st.days[6]).toBe('Closed');
    expect(st.closed[6]).toBe(true);
    expect(st.days[0].split('\n')[0]).toContain('–');
  });

  it('keeps store colors readable: light tint behind, dark shade for text', () => {
    expect(tint('#2563EB', 0.72).every((c) => c > 180)).toBe(true);
    expect(shade('#2563EB').every((c) => c < 110)).toBe(true);
    expect(tint('not a color')).toEqual([255, 255, 255]);
  });

  it('counts each day: working against what the open stores need', () => {
    const open = { closed: false } as never;
    const closed = { closed: true } as never;
    const s = {
      dates: ['2026-11-02', '2026-11-03', '2026-11-04'],
      dailyHeadCount: [9, 10, 4],
      storeCoverage: [
        { storeId: 1, minStaffPerDay: 5, dailyHours: [open, open, open] },
        { storeId: 2, minStaffPerDay: 4, dailyHours: [open, open, closed] },
        { storeId: null, minStaffPerDay: 0, dailyHours: [] },
      ],
    } as unknown as Schedule;
    expect(workingVsNeeded(s).map((c) => `${c.working}/${c.needed} ${c.label}`)).toEqual([
      '9/9 Exact',
      '10/9 +1',
      '4/5 1 short',
    ]);
  });

  it('builds a page by employee and a separate page by store', async () => {
    const s = {
      areaName: 'San Diego', weekStart: '2026-11-02', status: 'PUBLISHED', publishedAt: '2026-10-30T17:00:00Z',
      dates: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'],
      stores: [{ id: 1, name: 'Oceanside', code: 'OCN', label: 'OCN', color: '#2563EB', address: '1 Main St', minStaffPerDay: 1,
        hours: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map((day) =>
          ({ day, opensAt: '10:00', closesAt: '20:00', closed: false })) }],
      rows: [{ employeeName: 'Aisha Khan', homeStoreName: 'Oceanside', scheduledWorkDays: 6,
        days: Array.from({ length: 7 }, (_, i) => i === 0
          ? cell({ date: '2026-11-02', type: 'REQUESTED_OFF', storeId: null, offSource: 'RESERVED' })
          : cell({ date: `2026-11-0${i + 2}` })) }],
    } as unknown as Schedule;
    const blob = await buildSchedulePdf(s);
    const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
    expect(text).toContain('Schedule by employee');
    expect(text).toContain('Schedule by store');
    expect(text).toContain('Store locations');
    expect(text).toContain('AllianceTel');
    expect(text).toContain('ENTERPRISE SUITE');
    expect(text).not.toContain('Published');
    expect(text).not.toContain('1 people');
    expect(text).not.toContain('WORKING');
    expect(text).not.toContain('Reserved');
    expect(text).not.toContain('Requested');
    expect(text).toContain('OFF');
    expect(text).not.toContain('DAY OFF');
    expect(text).not.toContain('Day off');
    expect(text).not.toContain('6 days');
  });

  it('gives Operations people a table of their own: every store of the day, and never their tasks', async () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
    const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'];
    const stores = [{ id: 1, name: 'Oceanside', code: 'OCN', label: 'OCN', minStaffPerDay: 1, color: '#2563EB', address: '1 Main St',
      hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: false })) }];
    const stop = (storeId: number, storeName: string, storeColor: string, areaName: string) =>
      ({ storeId, storeName, storeColor, areaId: storeId > 1 ? 2 : 1, areaName });
    const opsDay = (date: string, i: number) => i === 6
      ? cell({ date, type: 'OFF', storeId: null, storeName: null })
      : cell({ date, storeId: null, storeName: null, storeColor: null, opensAt: null, closesAt: null,
        visits: i === 0
          ? [stop(1, 'Oceanside', '#2563EB', 'San Diego'), stop(7, 'Hollywood', '#DB2777', 'Los Angeles'), stop(8, 'Burbank', '#059669', 'Los Angeles')]
          : i === 1 ? [stop(1, 'Oceanside', '#2563EB', 'San Diego')] : [],
        tasksDone: 1, tasksTotal: 3 });
    const rows = [
      { employeeId: 1, employeeName: 'Aisha Khan', role: 'EMPLOYEE', days: dates.map((date) => cell({ date })) },
      { employeeId: 2, employeeName: 'Omar Reyes', role: 'OPERATIONS', storeless: true, days: dates.map(opsDay) },
    ];
    const s = { areaName: 'San Diego', weekStart: dates[0], status: 'PUBLISHED', dates, stores, rows } as unknown as Schedule;
    const text = new TextDecoder('latin1').decode(new Uint8Array(await (await buildSchedulePdf(s)).arrayBuffer()));
    expect(text).toContain('Compliance / Operations');
    expect(text.indexOf('Compliance / Operations')).toBeGreaterThan(text.indexOf('Aisha Khan'));
    expect(text.indexOf('Omar Reyes')).toBeGreaterThan(text.indexOf('Compliance / Operations'));
    for (const name of ['Oceanside', 'Hollywood', 'Burbank']) expect(text).toContain(name);
    expect(text).not.toContain('1/3');
    expect(text).not.toContain('Trainers');
  });

  it('builds the PDF when a store row is too tall to fit on the rest of a page (many stores, big teams)', async () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
    const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'];
    const stores = Array.from({ length: 9 }, (_, i) => ({
      id: i + 1, name: 'Store ' + (i + 1), code: 'S' + (i + 1), label: 'S' + (i + 1), minStaffPerDay: 2,
      color: '#2563EB', address: (100 + i) + ' Main St',
      hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: false })),
    }));
    // 45 people over 9 stores: five names in every store cell makes the rows tall enough to reach a page end.
    const rows = Array.from({ length: 45 }, (_, k) => ({
      employeeName: 'Person ' + k + ' Test', role: 'EMPLOYEE', trainee: false,
      days: dates.map((date) => cell({ date, storeId: (k % 9) + 1, storeName: 'Store ' + ((k % 9) + 1) })),
    }));
    const s = { areaName: 'Big Area', weekStart: dates[0], status: 'DRAFT', dates, stores, rows } as unknown as Schedule;
    const pdf = await buildSchedulePdf(s);
    expect(pdf.size).toBeGreaterThan(1000);
  });

  it('lists a big area plainly: managers, employees, floaters, trainees, with no sub area headings', async () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
    const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'];
    const subAreas = [{ id: 1, name: 'Northside' }, { id: 2, name: 'Southside' }];
    const stores = [{ id: 1, name: 'Oceanside', code: 'OCN', label: 'OCN', minStaffPerDay: 1, color: '#2563EB', address: '1 Main St',
      subAreaId: 1, hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: false })) }];
    const person = (employeeId: number, employeeName: string, over: object) =>
      ({ employeeId, employeeName, role: 'EMPLOYEE', subAreaId: null, days: dates.map((date) => cell({ date })), ...over });
    const rows = [
      person(1, 'Zed Trainee', { trainee: true, subAreaId: 1 }),
      person(2, 'Yara Floater', {}),
      person(3, 'Bob Southside', { subAreaId: 2 }),
      person(4, 'Mia Manager', { role: 'MANAGER', subAreaId: 2 }),
      person(5, 'Adam Northside', { subAreaId: 1 }),
      person(6, 'Nora Market', { role: 'MARKET_MANAGER' }),
    ];
    const s = { areaName: 'LA', weekStart: dates[0], status: 'DRAFT', dates, stores, rows, subAreas } as unknown as Schedule;
    expect(bigAreaRows(s, rows).map((r) => r.employeeName)).toEqual([
      'Nora Market', 'Mia Manager', 'Adam Northside', 'Bob Southside', 'Yara Floater', 'Zed Trainee',
    ]);
    expect(rows.map((r) => pdfKind(s, r))).toEqual(['TRAINEE', 'FLOATER', 'EMPLOYEE', 'MANAGER', 'EMPLOYEE', 'MARKET_MANAGER']);
    // An area that isn't split has no floater color.
    expect(pdfKind({ subAreas: [] }, rows[1])).toBe('EMPLOYEE');
    const text = new TextDecoder('latin1').decode(new Uint8Array(await (await buildSchedulePdf(s)).arrayBuffer()));
    expect(text).toContain('Floater');
    expect(text).toContain('Market Manager');
    expect(text.indexOf('Nora Market')).toBeLessThan(text.indexOf('Mia Manager'));
    expect(text).not.toContain('AREA-WIDE');
    expect(text).not.toContain('NORTHSIDE \\267');
    expect(text.indexOf('Mia Manager')).toBeLessThan(text.indexOf('Adam Northside'));
    expect(text.indexOf('Bob Southside')).toBeLessThan(text.indexOf('Yara Floater'));
    expect(text.indexOf('Yara Floater')).toBeLessThan(text.indexOf('Zed Trainee'));
  });

  it('puts several areas in one PDF, each starting on its own page', async () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
    const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15'];
    const area = (areaName: string, status: string, who: string) => ({
      areaName, weekStart: dates[0], status, dates,
      stores: [{ id: 1, name: areaName + ' Store', code: 'S1', label: 'S1', minStaffPerDay: 1, color: '#2563EB', address: '1 Main St',
        hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: false })) }],
      rows: [{ employeeId: 1, employeeName: who, role: 'EMPLOYEE', days: dates.map((date) => cell({ date })) }],
    }) as unknown as Schedule;
    const list = [area('LA', 'PUBLISHED', 'Aisha Khan'), area('San Diego', 'DRAFT', 'Daniel Kim')];
    expect(mergedPdfName(list)).toBe('AllianceTel-2-areas-2026-11-09-DRAFT.pdf');
    expect(mergedPdfName([list[0]])).toBe('AllianceTel-LA-2026-11-09.pdf');
    const text = new TextDecoder('latin1').decode(new Uint8Array(await (await buildSchedulesPdf(list)).arrayBuffer()));
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBe(4);
    expect(text.indexOf('Daniel Kim')).toBeGreaterThan(text.indexOf('Aisha Khan'));
    expect(text).toContain('Page 4 of 4');
    expect(text).toContain('San Diego');
  });

  it('shows at home the store someone is covering in another area, and a guest only on the day they are here', async () => {
    const week = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
    const dates = ['2026-11-09', '2026-11-10'];
    const s = {
      dates,
      stores: [{ id: 1, name: 'Oceanside', code: 'OCN', color: '#2563EB',
        hours: week.map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: false })) }],
      rows: [
        { employeeId: 1, employeeName: 'Aisha Khan', days: [cell({ lentTo: 'Hollywood · Los Angeles' }), cell({})] },
        { employeeId: 2, employeeName: 'Daniel Kim', days: [cell({}), cell({})] },
      ],
      borrowed: [{ id: 9, employeeId: 7, employeeName: 'Omar Reyes', homeAreaName: 'Los Angeles', date: dates[1], storeId: 1,
        storeName: 'Oceanside', storeColor: '#2563EB' }],
    } as unknown as Schedule;
    // At home: not on the store's team the day they are away, back the next day.
    const [st] = storeDetails(withGuests(s));
    expect(st.days[0]).not.toContain('Aisha');
    expect(st.days[1]).toContain('Aisha K.');
    expect(awayAt(s.rows[0].days[0])).toEqual({ store: 'Hollywood', area: 'Los Angeles' });
    expect(awayAt(s.rows[0].days[1])).toBeNull();
    const text = new TextDecoder('latin1').decode(new Uint8Array(await (await buildSchedulePdf(
      { ...withGuests(s), areaName: 'San Diego', weekStart: dates[0], status: 'DRAFT' } as Schedule)).arrayBuffer()));
    expect(text).toContain('Hollywood');
    expect(text).toContain('Los Angeles');
    // The guest: on the team only the day they cover, their other days empty.
    const guest = withGuests(s).rows[2];
    expect(st.days[1]).toContain('Omar');
    expect(st.days[0]).not.toContain('Omar');
    expect(guest.days.map((c) => isBlankDay(guest, c))).toEqual([true, false]);
  });

  it('shows a guest\'s whole week here too: their own store and area, or OFF, on the days they are not here', () => {
    const dates = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'];
    const s = {
      dates,
      stores: [{ id: 1, name: 'Oceanside', code: 'OCN', color: '#2563EB',
        hours: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'].map((day) => ({ day, opensAt: '10:00:00', closesAt: '20:00:00', closed: false })) }],
      rows: [],
      borrowed: [{ id: 9, employeeId: 7, employeeName: 'Omar Reyes', homeAreaName: 'Los Angeles', date: dates[1], storeId: 1,
        storeName: 'Oceanside', storeColor: '#2563EB' }],
      guestDays: [
        { employeeId: 7, date: dates[0], off: false, storeName: 'Hollywood', areaName: 'Los Angeles', storeColor: '#DB2777' },
        { employeeId: 7, date: dates[2], off: true, storeName: null, areaName: null, storeColor: null },
      ],
    } as unknown as Schedule;
    const guest = withGuests(s).rows[0];
    expect(guest.days.map((c) => c.type)).toEqual(['WORK', 'WORK', 'OFF', 'UNSET']);
    expect(awayAt(guest.days[0])).toEqual({ store: 'Hollywood', area: 'Los Angeles' });
    expect(awayAt(guest.days[1])).toBeNull();
    expect(guest.days.map((c) => isBlankDay(guest, c))).toEqual([false, false, false, true]);
    // A Market Manager brought in leads this area's schedule too, in the Market Manager's color.
    const led = withGuests({ ...s, subAreas: [{ id: 1, name: 'North' }],
      rows: [{ employeeId: 1, employeeName: 'Aisha Khan', role: 'MANAGER', subAreaId: 1, days: [] }],
      borrowed: [{ ...s.borrowed![0], role: 'MARKET_MANAGER' }] } as unknown as Schedule);
    expect(bigAreaRows(led, led.rows).map((r) => pdfKind(led, r))).toEqual(['MARKET_MANAGER', 'MANAGER']);
    expect(pdfKind(s, guest)).toBe('EMPLOYEE');
    // Only the day here counts at this area's store.
    const [st] = storeDetails(withGuests(s));
    expect(st.days.map((d) => d.includes('Omar'))).toEqual([false, true, false, false]);
  });
});