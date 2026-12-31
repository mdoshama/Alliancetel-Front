import { PenaltyRule, PenaltyTotal, StatGroup } from './models';

/** The company's clock (store hours and clock-ins are company-local times). */
const COMPANY_ZONE = 'America/Los_Angeles';

const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** "10:00:00" plus 15 is "10:15" (never past 23:59). */
export function addMinutes(time: string, minutes: number): string {
  const total = Math.max(0, Math.min(23 * 60 + 59, toMinutes(time) + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** The time now on the company's clock, "HH:mm", wherever the person clocking in sits. */
export function companyNow(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: COMPANY_ZONE, hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`;
}

/**
 * Minutes late, the same sum the server keeps: on time up to the grace period after the store opens; past it, every
 * minute since opening counts (grace 10, in at 10:14 when the store opens at 10: 14 minutes).
 */
export function lateMinutes(opensAt: string | null | undefined, clockIn: string | null | undefined, grace: number): number {
  if (!opensAt || !clockIn) return 0;
  const late = toMinutes(clockIn) - toMinutes(opensAt);
  return late > grace ? late : 0;
}

/** What that many minutes late cost by the rule; null when nothing is charged (rule off, nobody late, or left out). */
export function latePenalty(
  minutes: number,
  rule: PenaltyRule | null | undefined,
  who?: { role: string | null; trainee: boolean },
): number | null {
  if (!rule?.enabled || minutes <= 0 || !(rule.ratePerMinute > 0)) return null;
  const manager = who?.role === 'MANAGER' || who?.role === 'MARKET_MANAGER';
  if ((rule.managersExempt && manager) || (rule.traineesExempt && who?.trainee)) return null;
  const amount = rule.ratePerMinute * minutes;
  const capped = rule.maxPerDay != null && rule.maxPerDay > 0 ? Math.min(amount, rule.maxPerDay) : amount;
  return Math.round(capped * 100) / 100;
}

/** "$7.50" */
export function money(amount: number | null | undefined): string {
  return `$${(amount ?? 0).toFixed(2)}`;
}

/** The rule in a few words: "$0.50 per minute · after 10 min · up to $20 a day". */
export function ruleSummary(rule: PenaltyRule | null | undefined): string {
  if (!rule?.enabled || !(rule.ratePerMinute > 0)) return 'No penalty';
  return [
    `${money(rule.ratePerMinute)} per minute`,
    rule.graceMinutes > 0 ? `after ${rule.graceMinutes} min` : null,
    rule.maxPerDay ? `up to ${money(rule.maxPerDay)} a day` : null,
  ].filter(Boolean).join(' · ');
}

/** The month's penalties as a CSV for payroll: one line per person, then the total. */
export function penaltiesCsv(list: PenaltyTotal[]): string {
  const cell = (v: string | number | null) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows: (string | number | null)[][] = [
    ['Name', 'NTID', 'Area', 'Late days', 'Minutes late', 'Excused', 'Penalty'],
    ...list.map((p) => [p.name, p.employeeCode, p.areaName, p.lateDays, p.minutes, p.waived.toFixed(2), p.total.toFixed(2)]),
    ['Total', '', '', list.reduce((n, p) => n + p.lateDays, 0), list.reduce((n, p) => n + p.minutes, 0),
      list.reduce((n, p) => n + p.waived, 0).toFixed(2), list.reduce((n, p) => n + p.total, 0).toFixed(2)],
  ];
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** "2026-12" moved by a number of months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Of the days clocked in, the share on time, as a whole percent (100 when there were none). */
export function onTimeRate(g: Pick<StatGroup, 'clockIns' | 'late'>): number {
  return g.clockIns > 0 ? Math.round(((g.clockIns - g.late) / g.clockIns) * 100) : 100;
}

/** What the statistics can be read by. */
export type StatMetric = 'ontime' | 'late' | 'minutes' | 'total';

/** A line's number for the metric in view. */
export function statValue(g: StatGroup, metric: StatMetric): number {
  return metric === 'ontime' ? onTimeRate(g) : metric === 'late' ? g.late : metric === 'minutes' ? g.minutes : g.total;
}

/** Lines ranked worst first for the metric: the lowest share on time, or the most late days, minutes or penalty. */
export function worstFirst(list: StatGroup[], metric: StatMetric): StatGroup[] {
  const dir = metric === 'ontime' ? 1 : -1;
  return [...list].sort((a, b) => dir * (statValue(a, metric) - statValue(b, metric)) || a.name.localeCompare(b.name));
}
