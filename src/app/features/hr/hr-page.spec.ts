import { describe, expect, it } from 'vitest';
import { shiftMonth } from '../../core/late-penalty';

describe('payroll months', () => {
  it('keeps the month picker inside a real calendar', () => {
    expect(shiftMonth('2026-03', 0)).toBe('2026-03');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});
