import { DayCell, EmployeeRow } from '../../core/models';
import { weekShape } from './week-shape';

function row(types: string[], expected: number): EmployeeRow {
  return { expectedWorkDays: expected, days: types.map((type) => ({ type }) as unknown as DayCell) } as EmployeeRow;
}

describe('weekShape', () => {
  it('flags a week with no day off, even for someone set to work all 7 days', () => {
    expect(weekShape(row(Array(7).fill('WORK'), 6)).shape).toBe('none-off');
    expect(weekShape(row(Array(7).fill('WORK'), 7)).shape).toBe('none-off');
  });

  it('tells extra, fewer and as-planned weeks apart', () => {
    expect(weekShape(row(['WORK', 'WORK', 'WORK', 'WORK', 'WORK', 'WORK', 'OFF'], 5))).toEqual({ worked: 6, off: 1, shape: 'extra' });
    expect(weekShape(row(['WORK', 'WORK', 'WORK', 'WORK', 'OFF', 'OFF', 'REQUESTED_OFF'], 6)).shape).toBe('fewer');
    expect(weekShape(row(['WORK', 'WORK', 'WORK', 'WORK', 'WORK', 'WORK', 'REQUESTED_OFF'], 6)).shape).toBe('ok');
  });

  it("doesn't call a half-placed draft a week with no day off", () => {
    expect(weekShape(row(['WORK', 'WORK', 'UNSET', 'UNSET', 'UNSET', 'UNSET', 'UNSET'], 6)).shape).toBe('fewer');
  });
});
