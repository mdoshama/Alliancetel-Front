import { EmployeeRow } from '../../core/models';

/** How someone's week compares with the days they work. */
export type WeekShape = 'none-off' | 'extra' | 'fewer' | 'ok';

/**
 * How one person's week compares with the days they normally work. Working every day with no day off at all comes
 * first (it's the one to look at), then more days than usual, fewer, or as planned. Days not placed yet don't count.
 */
export function weekShape(row: EmployeeRow): { worked: number; off: number; shape: WeekShape } {
  const placed = row.days.filter((d) => d.type !== 'UNSET');
  const worked = placed.filter((d) => d.type === 'WORK').length;
  const off = placed.length - worked;
  const shape: WeekShape = worked > 0 && off === 0 && placed.length === row.days.length ? 'none-off'
    : worked > row.expectedWorkDays ? 'extra'
    : worked < row.expectedWorkDays ? 'fewer' : 'ok';
  return { worked, off, shape };
}
