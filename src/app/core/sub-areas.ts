import { EmployeeRow, Schedule } from './models';

/** Market Managers on top, then managers, Area Managers, operations and trainers, employees, trainees. */
const roleRank = (r: { role: string; trainee?: boolean }) =>
  r.role === 'MARKET_MANAGER' ? 0 : r.role === 'MANAGER' ? 1 : r.role === 'AREA_MANAGER' ? 2
    : r.role === 'OPERATIONS' || r.role === 'TRAINER' ? 3 : r.trainee ? 5 : 4;

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

/** True when the schedule's area is split into sub areas (big areas only). */
export function hasSubAreas(s: Pick<Schedule, 'subAreas'> | null | undefined): boolean {
  return (s?.subAreas?.length ?? 0) > 0;
}

/**
 * Where a person sits on a schedule split into sub areas: 0 = managers with no sub area (on top), then the sub areas
 * A to Z (1…n), then everyone else with no sub area, the area's floaters (n + 1). Always 0 when the area isn't split.
 */
export function subAreaRank(s: Pick<Schedule, 'subAreas'>, r: Pick<EmployeeRow, 'role' | 'subAreaId'>): number {
  const subs = s.subAreas ?? [];
  if (subs.length === 0) return 0;
  const i = subs.findIndex((x) => x.id === r.subAreaId);
  if (i >= 0) return i + 1;
  return roleRank(r) <= 3 ? 0 : subs.length + 1;
}

/** The heading of a group from {@link subAreaRank}. */
export function subAreaTitle(s: Pick<Schedule, 'subAreas'>, rank: number, floaters = 'Floaters'): string {
  const subs = s.subAreas ?? [];
  return rank === 0 ? 'Managers' : (subs[rank - 1]?.name ?? floaters);
}

/** Rows in schedule order: by sub area group when the area is split, then managers, employees, trainees, A to Z. */
export function sortRows<T extends Pick<EmployeeRow, 'role' | 'subAreaId' | 'employeeName' | 'trainee'>>(
  s: Pick<Schedule, 'subAreas'>,
  rows: readonly T[],
): T[] {
  return [...rows].sort(
    (a, b) => subAreaRank(s, a) - subAreaRank(s, b) || roleRank(a) - roleRank(b) || byName(a.employeeName, b.employeeName),
  );
}

/**
 * The heading to show above a row: set for the first row of each sub area group (rows already in {@link sortRows}
 * order), with how many rows the group has. Empty when the area isn't split.
 */
export function subAreaHeads<T extends Pick<EmployeeRow, 'employeeId' | 'role' | 'subAreaId'>>(
  s: Pick<Schedule, 'subAreas'>,
  rows: readonly T[],
  floaters = 'Floaters',
): Map<number, { name: string; count: number }> {
  const heads = new Map<number, { name: string; count: number }>();
  if (!hasSubAreas(s)) return heads;
  let last = -1;
  let head: { name: string; count: number } | null = null;
  for (const r of rows) {
    const rank = subAreaRank(s, r);
    if (rank !== last || !head) {
      const name =
        rank === 0 && rows.some((x) => x.role === 'OPERATIONS' || x.role === 'TRAINER') ? 'Managers & Operations' : subAreaTitle(s, rank, floaters);
      head = { name, count: 0 };
      heads.set(r.employeeId, head);
      last = rank;
    }
    head.count++;
  }
  return heads;
}

/** A store's place when the area is split: its sub area's (1…n), stores with none last. 0 when the area isn't split. */
export function storeSubAreaRank(s: Pick<Schedule, 'subAreas'>, subAreaId: number | null | undefined): number {
  const subs = s.subAreas ?? [];
  if (subs.length === 0) return 0;
  const i = subs.findIndex((x) => x.id === subAreaId);
  return i >= 0 ? i + 1 : subs.length + 1;
}

/** A sub area's name by id, or null. */
export function subAreaName(s: Pick<Schedule, 'subAreas'>, id: number | null | undefined): string | null {
  return (s.subAreas ?? []).find((x) => x.id === id)?.name ?? null;
}
