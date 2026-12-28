import { BorrowedShift, DayCell, EmployeeRow, GuestDay, Schedule } from './models';

/** Someone brought in from another area, as one line of the week: the store on each day they cover, nothing else. */
export interface GuestRow {
  employeeId: number;
  employeeName: string;
  homeAreaName: string | null;
  /** True for a Market Manager: on top of the PDF and day image here too, in the Market Manager's color. */
  marketManager: boolean;
  /** One per date of the week: the day they cover a store here, or null. */
  days: (BorrowedShift | null)[];
  workDays: number;
}

/** People brought in from other areas, A to Z, one line each. */
export function guestRows(s: Pick<Schedule, 'dates' | 'borrowed'>): GuestRow[] {
  const byPerson = new Map<number, GuestRow>();
  for (const b of s.borrowed ?? []) {
    const i = s.dates.indexOf(b.date);
    if (i < 0) continue;
    let g = byPerson.get(b.employeeId);
    if (!g) {
      g = { employeeId: b.employeeId, employeeName: b.employeeName, homeAreaName: b.homeAreaName, marketManager: b.role === 'MARKET_MANAGER', days: s.dates.map(() => null), workDays: 0 };
      byPerson.set(b.employeeId, g);
    }
    g.days[i] = b;
    g.workDays++;
  }
  return [...byPerson.values()].sort((a, b) => a.employeeName.localeCompare(b.employeeName, undefined, { sensitivity: 'base' }));
}

/**
 * The schedule with the people brought in from other areas added as rows of their own, for the PDF and the day image:
 * on the days they cover a store they work there; the other days say where they are instead (their own store and
 * area, or OFF), the same as their home schedule, and stay blank only when nothing is decided there yet. `onlyDay`
 * keeps just the people here that day (the day image shows one day).
 */
export function withGuests(s: Schedule, onlyDay?: number): Schedule {
  const guests = guestRows(s).filter((g) => onlyDay === undefined || g.days[onlyDay] !== null);
  if (guests.length === 0) return s;
  const elsewhere = new Map<string, GuestDay>((s.guestDays ?? []).map((d) => [`${d.employeeId}|${d.date}`, d]));
  const rows: EmployeeRow[] = guests.map((g) => ({
    // Negative, so a guest never collides with a person of this area.
    employeeId: -g.employeeId,
    employeeCode: '',
    employeeName: g.homeAreaName ? `${g.employeeName} (${shortArea(g.homeAreaName)})` : g.employeeName,
    role: g.marketManager ? 'MARKET_MANAGER' : 'EMPLOYEE',
    homeStoreId: null,
    homeStoreName: null,
    storeRole: 'FLOATER',
    expectedWorkDays: g.workDays,
    scheduledWorkDays: g.workDays,
    days: g.days.map((b, i): DayCell => {
      const hours = b ? s.stores.find((st) => st.id === b.storeId)?.hours?.[i] : undefined;
      // Not here that day: off, or working at a store of another area (shown like on their home schedule).
      const away = b ? undefined : elsewhere.get(`${g.employeeId}|${s.dates[i]}`);
      return {
        entryId: 0,
        date: s.dates[i],
        type: b ? 'WORK' : away ? (away.off ? 'OFF' : 'WORK') : 'UNSET',
        lentTo: away && !away.off ? [away.storeName ?? 'Work', away.areaName].filter(Boolean).join(' · ') : null,
        storeId: b?.storeId ?? null,
        storeName: b?.storeName ?? null,
        storeLabel: null,
        storeColor: b?.storeColor ?? null,
        autoAssigned: false,
        manuallyEdited: false,
        opensAt: hours && !hours.closed ? hours.opensAt : null,
        closesAt: hours && !hours.closed ? hours.closesAt : null,
        storeClosed: false,
        request: null,
        changedFrom: b?.addedAfterPublish ? 'Not on the schedule' : null,
      } as DayCell;
    }),
  } as EmployeeRow));
  return { ...s, rows: [...s.rows, ...rows] };
}

/** A day left empty in the PDF and the day image: a guest's line is blank on the days they aren't here. */
export function isBlankDay(row: Pick<EmployeeRow, 'employeeId'>, cell: Pick<DayCell, 'type'> | null | undefined): boolean {
  return !!cell && row.employeeId < 0 && cell.type === 'UNSET';
}

/**
 * Someone covering a store in another area that day, for their home schedule's PDF and day image: the store they are
 * at and its area ("Hollywood · Los Angeles" is Hollywood, Los Angeles), so everyone at home knows where they are.
 * Null on any other day.
 */
export function awayAt(cell: Pick<DayCell, 'lentTo'> | null | undefined): { store: string; area: string } | null {
  const text = cell?.lentTo?.trim();
  if (!text) return null;
  const [store, ...rest] = text.split(' · ');
  return { store: store.trim(), area: rest.join(' · ').trim() };
}

/** Working at that store of this area that day (someone away covering another area doesn't count). */
export function worksAt(cell: Pick<DayCell, 'type' | 'storeId' | 'lentTo'> | null | undefined, storeId: number): boolean {
  return cell?.type === 'WORK' && cell.storeId === storeId && !cell.lentTo;
}

/** A short tag for an area, to fit beside a name: "Los Angeles" is "LA", "Oceanside" is "Oce". */
export function shortArea(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return words.map((w) => w[0].toUpperCase()).join('');
  return name.trim().slice(0, 3);
}
