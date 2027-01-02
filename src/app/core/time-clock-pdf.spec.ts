import { describe, expect, it } from 'vitest';
import { TimeClockRow } from './models';
import { attendanceLines, attendanceStatus, timeClockPdfName } from './time-clock-pdf';
import { timeClockImageHeight, timeClockImageName } from './time-clock-image';

const row = (over: Partial<TimeClockRow>): TimeClockRow => ({
  employeeId: 1, name: 'Ana Lopez', employeeCode: 'NT1', areaName: 'San Diego', storeId: 1, storeName: 'Oceanside',
  storeColor: '#2563eb', scheduled: true, opensAt: '10:00:00', entryId: null, clockIn: null, clockOut: null,
  clockedInBy: null, clockedOutBy: null, note: null, minutesLate: 0, missing: false, hoursWorked: null,
  role: 'EMPLOYEE', trainee: false, areaId: 1, homeStoreId: 1, dayNote: null, changed: false, penalty: null,
  penaltyWaived: false, penaltyNote: null, cameraEntryId: null, cameraIn: null, cameraOut: null, cameraLate: 0, uniformOk: null, uniformMissing: [], ...over,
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

  it('lists everyone once for the PDF and the image: scheduled, extra, then absent, and never what late cost', () => {
    const day = {
      date: '2026-11-26',
      rows: [
        row({ name: 'Ana Lopez', clockIn: '10:20:00', minutesLate: 20, penalty: 10 }),
        row({ employeeId: 2, name: 'Ben Cruz', dayNote: 'Covering for Cy Diaz' }),
      ],
      others: [row({ employeeId: 3, name: 'Dee Ext', scheduled: false, clockIn: '11:00:00' }), row({ employeeId: 4, name: 'Eli Off', scheduled: false })],
      out: [row({ employeeId: 5, name: 'Cy Diaz', scheduled: false, dayNote: 'Sick · flu' })],
    } as never;
    const lines = attendanceLines(day);
    expect(lines.map((l) => `${l.name}:${l.status.text}`)).toEqual(['Ana Lopez:Late 20m', 'Ben Cruz:Waiting', 'Dee Ext:Extra', 'Cy Diaz:Sick']);
    expect(lines[3].sub).toBe('Covered by Ben Cruz');
    expect(JSON.stringify(lines)).not.toContain('10.00');
    expect(timeClockImageName(day, 'San Diego')).toBe('AllianceTel-Attendance-San-Diego-2026-11-26.png');
    // Taller with every line; lines with a second line of text are taller.
    expect(timeClockImageHeight(lines)).toBeGreaterThan(timeClockImageHeight(lines.slice(0, 1)));
    expect(timeClockImageHeight([])).toBeGreaterThan(400);
  });
});
