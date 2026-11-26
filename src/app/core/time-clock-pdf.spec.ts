import { describe, expect, it } from 'vitest';
import { TimeClockRow } from './models';
import { attendanceStatus, timeClockPdfName } from './time-clock-pdf';

const row = (over: Partial<TimeClockRow>): TimeClockRow => ({
  employeeId: 1, name: 'Ana Lopez', employeeCode: 'NT1', areaName: 'San Diego', storeId: 1, storeName: 'Oceanside',
  storeColor: '#2563eb', scheduled: true, opensAt: '10:00:00', entryId: null, clockIn: null, clockOut: null,
  clockedInBy: null, clockedOutBy: null, note: null, minutesLate: 0, missing: false, hoursWorked: null,
  role: 'EMPLOYEE', trainee: false, areaId: 1, homeStoreId: 1, dayNote: null, changed: false, ...over,
});

describe('time clock PDF', () => {
  it('names the file by area and day', () => {
    const day = { date: '2026-11-26' } as never;
    expect(timeClockPdfName(day, 'San Diego')).toBe('AllianceTel-Attendance-San-Diego-2026-11-26.pdf');
    expect(timeClockPdfName(day, null)).toBe('AllianceTel-Attendance-All-areas-2026-11-26.pdf');
  });

  it('says on time, late, not in or scheduled', () => {
    expect(attendanceStatus(row({ clockIn: '10:00:00' }), false).text).toBe('On time');
    expect(attendanceStatus(row({ clockIn: '10:20:00', minutesLate: 20 }), false).text).toBe('Late 20m');
    expect(attendanceStatus(row({ missing: true }), false).text).toBe('Not in');
    expect(attendanceStatus(row({}), true).text).toBe('Scheduled');
  });
});
