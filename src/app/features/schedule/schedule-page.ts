import { Component, DestroyRef, HostListener, OnInit, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { firstValueFrom, of, switchMap } from 'rxjs';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { matchesSearch, matchesPerson } from '../../core/paging';
import { AuthService } from '../../core/auth.service';
import { LiveChange, LiveService } from '../../core/live.service';
import { addDays, formatDay, formatWeekRange, today, weekStartOf } from '../../core/date-utils';
import {
  Area,
  CoverageGap,
  DAY_TYPE_LABELS,
  DayCell,
  DayHours,
  DayType,
  EmployeeRow,
  OFF_SOURCES,
  OffSource,
  Schedule,
  STORE_ROLE_HELP,
  STORE_ROLE_LABELS,
  StoreRef,
  DayOffImpact,
  WeekRequest,
  DayOffSuggestion,
  DraftSummary,
  ScheduleKind,
  WeekRequestStatus,
  WeekRequestPerson,
  PastWeekStatus,
  visitNames,
  visitsLabel,
  BorrowCandidate,
  BorrowedShift,
  isRoamingRole,
} from '../../core/models';
import { RULES, formatPhone } from '../../core/validation';
import { IMPACT_BADGE, approvalCard } from '../../core/day-off-impact';
import { formatHours, formatTime, minOn } from '../../core/store-hours';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { Modal } from '../../shared/modal';
import { EmergencyRequest } from '../day-off/emergency-request';
import { OpsDayPlan } from './ops-day-plan';
import { buildSchedulePdf, buildSchedulesPdf, downloadBlob, mergedPdfName, schedulePdfName, sharePdf, workingVsNeeded, shareFile } from '../../core/schedule-pdf';
import { buildDayImage, dayImageName } from '../../core/schedule-day-image';
import { sortRows, storeSubAreaRank, subAreaHeads, subAreaName } from '../../core/sub-areas';
import { guestRows, withGuests } from '../../core/schedule-guests';

const SCHEDULE_VIEW_KEY = 'alliancetel.scheduleView';
const SCHEDULE_TAB_KEY = 'alliancetel.scheduleTab';

function readScheduleTab(): ScheduleKind {
  try {
    const v = localStorage.getItem(SCHEDULE_TAB_KEY);
    return v === 'SYSTEM' || v === 'EMPTY' || v === 'DAYS_OFF' ? v : 'MAIN';
  } catch {
    return 'MAIN';
  }
}

/** The four ways to make a week, shown as tabs to managers and admins. Each is its own schedule. */
const SCHEDULE_TABS: { kind: ScheduleKind; title: string; icon: string; help: string }[] = [
  { kind: 'SYSTEM', title: 'By system', icon: 'bi-cpu', help: 'Built by the system. Your changes stay.' },
  { kind: 'MAIN', title: 'Schedule', icon: 'bi-calendar-check', help: 'Generate, then edit. Staff see it once published.' },
  { kind: 'EMPTY', title: 'Empty draft', icon: 'bi-grid-3x3', help: 'Blank. Place everyone yourself.' },
  { kind: 'DAYS_OFF', title: 'Day-off draft', icon: 'bi-moon-stars', help: 'Days off filled in. Fill primaries, secondaries; floaters by hand.' },
];

function readScheduleView(): 'people' | 'stores' {
  try {
    return localStorage.getItem(SCHEDULE_VIEW_KEY) === 'stores' ? 'stores' : 'people';
  } catch {
    return 'people';
  }
}

/** One person on one day, as shown in the "By store" view. */
interface StorePerson {
  row: EmployeeRow;
  dayIndex: number;
  cell: DayCell;
}

/** Someone who could be added to a short store on a day: they work that day and the move doesn't open a new gap. */
interface FillCandidate {
  row: EmployeeRow;
  cell: DayCell;
  /** Where they are now, e.g. "Oceanside (3 of 2 needed)" or "No store yet". */
  from: string;
  /** They asked for this day off (still waiting for a decision). */
  pendingRequest: boolean;
}

interface FillGap {
  gap: CoverageGap;
  dayIndex: number;
  missing: number;
  candidates: FillCandidate[];
}

const STORE_TEAMS_KEY = 'at.schedule.storeTeams';
const REQUEST_NAMES_KEY = 'at.schedule.requestNames';

/** A yes/no choice remembered on this device ('1' / '0'); the default when nothing is saved or storage is off. */
function readFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

function saveFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // Storage can be unavailable (private mode); the choice just isn't remembered.
  }
}

interface StoreBoardRow {
  storeId: number | null;
  /** Set on the first store of each sub area (areas split into sub areas): the heading above it. */
  head?: string;
  /** Short code for narrow screens. */
  code: string;
  name: string;
  color: string | null;
  min: number;
  /** Days whose minimum differs from the usual one, e.g. "Sun 2". */
  exceptions: string;
  cells: { people: StorePerson[]; guests: BorrowedShift[]; hours: DayHours | null; closed: boolean; short: boolean; min: number }[];
  /** Who can work at this store: its own people (primary, secondary), then the floaters who may be sent here. */
  team: StoreTeamMember[];
}

/** Someone who can work at a store, with their week so far: days working against the days they work a week. */
interface StoreTeamMember {
  row: EmployeeRow;
  /** P, S or F: primary or secondary here, or a floater who can come here. */
  role: 'PRIMARY' | 'SECONDARY' | 'FLOATER';
  /** Days they're working this week (anywhere), and how many of those are at this store. */
  working: number;
  here: number;
}

/** One group of the "who asked for their days off" strip. */
interface RequestGroup {
  key: 'yes' | 'given' | 'regular' | 'no' | 'denied' | 'full';
  title: string;
  icon: string;
  people: WeekRequestPerson[];
}

/** One day an Area Manager proposes to change: Off, or Work (at a store). */
interface ProposedChange {
  employeeId: number;
  employeeName: string;
  date: string;
  type: 'WORK' | 'OFF';
  storeId: number | null;
  /** What it would become, in a word: "Off", a store's name, "Work". */
  label: string;
}

/** Someone with a day not placed yet (drafts built by hand). */
function hasBlank(r: EmployeeRow): boolean {
  return r.days.some((c) => c.type === 'UNSET');
}

/** 0 = Market Managers (on top), 1 = managers, 2 = Area Managers, 3 = operations and trainers, 4 = employees, 5 = trainees. */
export function rowGroup(r: { role: string; trainee?: boolean }): number {
  if (r.role === 'MARKET_MANAGER') return 0;
  if (r.role === 'MANAGER') return 1;
  if (r.role === 'AREA_MANAGER') return 2;
  return r.role === 'OPERATIONS' || r.role === 'TRAINER' ? 3 : r.trainee ? 5 : 4;
}

@Component({
  selector: 'app-schedule-page',
  imports: [FormsModule, RouterLink, DatePipe, NgTemplateOutlet, Modal, EmergencyRequest, OpsDayPlan],
  templateUrl: './schedule-page.html',
})
export class SchedulePage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  protected readonly live = inject(LiveService);
  private readonly destroyRef = inject(DestroyRef);

  /** A change from another screen arrived while this one was busy (editing a day, dragging): apply it after. */
  private readonly pendingRemote = signal<LiveChange | null>(null);
  /** "Updated just now by Aisha", shown for a few seconds after a live refresh. */
  protected readonly remoteNote = signal<string | null>(null);
  private remoteNoteTimer: ReturnType<typeof setTimeout> | undefined;

  /** True while reloading would get in the way of what the person is doing on this screen. */
  private readonly busy = computed(
    () =>
      this.editing() !== null ||
      this.placing() !== null ||
      this.drag() !== null ||
      this.working() ||
      this.deciding() !== null ||
      this.suggestions().length > 0,
  );

  private readonly applyPendingRemote = effect(() => {
    const change = this.pendingRemote();
    if (change && !this.busy()) {
      this.pendingRemote.set(null);
      this.refreshFromRemote(change);
    }
  });

  /** Query params: ?area=1&week=2026-11-02 */
  readonly area = input<string>();
  readonly week = input<string>();

  /** Days a manager can set by hand. Approved days off only come from approving a request. */
  protected readonly dayTypes: DayType[] = ['WORK', 'OFF'];
  protected readonly dayTypeLabels = DAY_TYPE_LABELS;
  protected readonly todayIso = today();
  protected readonly format = formatDay;

  protected readonly areas = signal<Area[]>([]);
  protected readonly areaId = signal<number | null>(null);
  /** Managers and admins plan ahead, so they start on next week; employees see the week they're in. */
  protected readonly weekStart = signal(this.defaultWeek());
  /** Managers: who has sent their day-off request for this week. */
  protected readonly requestStatus = signal<WeekRequestStatus | null>(null);
  /** Two days picked for the same person: they must be different days. */
  protected readonly duplicatePick = computed(() => {
    const seen = new Set<string>();
    for (const x of this.chosenSuggestions()) {
      const key = x.employeeId + '|' + x.pick;
      if (seen.has(key)) return x.name;
      seen.add(key);
    }
    return null;
  });
  protected readonly suggestOpen = signal(false);
  protected readonly suggesting = signal(false);
  protected readonly suggestions = signal<(DayOffSuggestion & { pick: string; include: boolean })[]>([]);
  protected readonly schedule = signal<Schedule | null>(null);
  protected readonly loading = signal(false);
  protected readonly working = signal(false);
  /** Show only people working at this store (null = everyone). */
  protected readonly storeFilter = signal<number | null>(null);

  // "Edit day" panel
  protected readonly editing = signal<{ row: EmployeeRow; dayIndex: number } | null>(null);
  protected readonly storeRoleLabels = STORE_ROLE_LABELS;
  protected readonly storeRoleHelp = STORE_ROLE_HELP;
  protected editType: DayType = 'WORK';
  protected editStoreId: number | null = null;
  protected readonly swapWith = signal<number | null>(null);
  protected weekStoreId: number | null = null;

  /** The cell being edited, re-read from the latest schedule after each change. */
  protected readonly editCell = computed(() => {
    const e = this.editing();
    const row = e && this.schedule()?.rows.find((r) => r.employeeId === e.row.employeeId);
    return e && row ? { row, cell: row.days[e.dayIndex], dayIndex: e.dayIndex } : null;
  });

  /**
   * Colleagues working at another store that day, to trade stores with. Only two working people can swap: someone who
   * is off is never put to work by a swap.
   */
  protected readonly swapCandidates = computed(() => {
    const e = this.editCell();
    const s = this.schedule();
    if (!e || !s || e.cell.type !== 'WORK') {
      return [];
    }
    return s.rows
      .filter((r) => r.employeeId !== e.row.employeeId)
      .map((r) => ({ row: r, cell: r.days[e.dayIndex] }))
      .filter((c) => c.cell.type === 'WORK' && c.cell.storeId !== e.cell.storeId)
      .sort((a, b) => (a.cell.storeName ?? '~').localeCompare(b.cell.storeName ?? '~'));
  });

  // ---------- "By store" view ----------
  // The same week, one row per store: who works where each day, coverage against the minimum, and who is off.

  // The two hand-built drafts open by store (drag names onto stores); the other tabs remember the last choice.
  protected readonly view = signal<'people' | 'stores'>(
    readScheduleTab() === 'EMPTY' || readScheduleTab() === 'DAYS_OFF' ? 'stores' : readScheduleView());

  protected setView(view: 'people' | 'stores'): void {
    this.view.set(view);
    try {
      localStorage.setItem(SCHEDULE_VIEW_KEY, view);
    } catch {
      // Storage can be unavailable (private mode); the choice just isn't remembered.
    }
  }

  protected readonly storeView = computed(() => {
    const s = this.schedule();
    if (!s) {
      return { stores: [] as StoreBoardRow[], off: [] as StorePerson[][], blank: [] as StorePerson[][], ops: [] as StorePerson[][] };
    }
    const filter = this.storeFilter();
    const subFilter = this.activeSubArea();
    const subOf = this.storeSubAreas();
    // Managers first, trainees last; A to Z within each.
    const byName = (a: StorePerson, b: StorePerson) =>
      rowGroup(a.row) - rowGroup(b.row) || a.row.employeeName.localeCompare(b.row.employeeName);
    const stores: StoreBoardRow[] = s.storeCoverage
      .filter((c) => filter == null || c.storeId === filter)
      .filter((c) => subFilter == null || (c.storeId !== null && (subOf.get(c.storeId) ?? 0) === subFilter))
      .map((c): StoreBoardRow => ({
        storeId: c.storeId,
        name: c.storeName,
        /** Short code (e.g. "OCN") for narrow screens. */
        code: c.label || this.initialsOf(c.storeName),
        color: c.color,
        min: c.minStaffPerDay,
        exceptions: s.dates
          .map((d, i) => ({ d, m: minOn(c, i) }))
          .filter((x, i) => c.storeId !== null && !c.dailyHours[i]?.closed && x.m !== c.minStaffPerDay)
          .map((x) => `${this.format(x.d, { weekday: 'short' })} ${x.m}`)
          .join(' · '),
        cells: s.dates.map((_, i) => {
          // Someone away at another area's store that day isn't here; someone brought in from another area is.
          const people = s.rows
            .filter((r) => r.days[i].type === 'WORK' && r.days[i].storeId === c.storeId && !r.days[i].lentTo)
            .map((r) => ({ row: r, dayIndex: i, cell: r.days[i] }))
            .sort(byName);
          const guests = (s.borrowed ?? []).filter((b) => b.storeId === c.storeId && b.date === s.dates[i]);
          const hours = c.dailyHours[i] ?? null;
          const closed = c.storeId !== null && !!hours?.closed;
          const min = minOn(c, i);
          return {
            people,
            guests,
            hours,
            closed,
            min,
            short: c.storeId !== null && !closed && people.length + guests.length < min,
          };
        }),
        team: c.storeId === null ? [] : this.storeTeam(s, c.storeId),
      }));
    const off = s.dates.map((_, i) =>
      s.rows
        .filter((r) => r.days[i].type !== 'WORK' && r.days[i].type !== 'UNSET')
        .map((r) => ({ row: r, dayIndex: i, cell: r.days[i] }))
        .sort(byName),
    );
    if (s.subAreas?.length) {
      // Big areas: stores grouped by sub area (A to Z), each group under its name; stores with none come last.
      const rank = (st: StoreBoardRow) =>
        st.storeId === null ? Number.MAX_SAFE_INTEGER : storeSubAreaRank(s, subOf.get(st.storeId));
      stores.sort((a, b) => rank(a) - rank(b));
      let last = -1;
      for (const st of stores) {
        if (st.storeId !== null && rank(st) !== last) {
          last = rank(st);
          st.head = subAreaName(s, subOf.get(st.storeId)) ?? 'No sub area';
        }
      }
    }
    // Drafts built by hand: people not placed yet that day.
    const blank = s.dates.map((_, i) =>
      s.rows
        .filter((r) => r.days[i].type === 'UNSET')
        .map((r) => ({ row: r, dayIndex: i, cell: r.days[i] }))
        .sort(byName),
    );
    // Operations people work with no store: one row of their own, not under any store.
    const ops = s.dates.map((_, i) =>
      s.rows
        .filter((r) => r.storeless && r.days[i].type === 'WORK')
        .map((r) => ({ row: r, dayIndex: i, cell: r.days[i] }))
        .sort(byName),
    );
    return { stores, off, blank, ops };
  });

  /**
   * Who is open to work at a store: the people whose home store it is (primary first, then secondary), then the
   * floaters who may be sent there (any store when they have no list). Each with their days this week.
   */
  private storeTeam(s: Schedule, storeId: number): StoreTeamMember[] {
    const order = { PRIMARY: 0, SECONDARY: 1, FLOATER: 2 };
    const out: StoreTeamMember[] = [];
    for (const row of s.rows) {
      if (row.storeless) continue;
      const home = row.homeStoreId === storeId;
      const floater = (row.storeRole ?? 'FLOATER') === 'FLOATER';
      const listed = !!row.floatStoreIds?.includes(storeId);
      // Their own store; a floater with no list (any store) or with this store on it; anyone else given this store.
      if (!home && !listed && !(floater && !row.floatStoreIds?.length)) continue;
      out.push({
        row,
        role: home && !floater ? (row.storeRole as 'PRIMARY' | 'SECONDARY') : 'FLOATER',
        working: row.days.filter((d) => d.type === 'WORK').length,
        here: row.days.filter((d) => d.type === 'WORK' && d.storeId === storeId && !d.lentTo).length,
      });
    }
    return out.sort((a, b) => order[a.role] - order[b.role] || a.row.employeeName.localeCompare(b.row.employeeName));
  }

  // ---------- Dragging with a finger (phones and tablets) ----------
  // Browsers don't drag-and-drop on touch screens, so a finger drag is followed by hand: the name lifts off as a
  // small tag under the finger, the day boxes it can go to light up, and letting go drops it there. From the tray
  // at the bottom a name is dragged straight up; a name on the board (or in a list) is pressed for a moment first,
  // so scrolling still works.

  private touchDrag: {
    team?: EmployeeRow;
    cell?: { row: EmployeeRow; dayIndex: number };
    label: string;
    mode: 'now' | 'hold';
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
    timer?: ReturnType<typeof setTimeout>;
    ghost?: HTMLElement;
  } | null = null;
  /** A finger is dragging a name: the tray and bars step back so the board is clear. */
  protected readonly fingerDragging = signal(false);

  private readonly onTouchMove = (ev: TouchEvent): void => this.touchMove(ev);
  private readonly onTouchEnd = (ev: TouchEvent): void => this.touchEnd(ev);

  /** A finger went down on a name from a list ("now": drag straight away, upwards; "hold": press a moment first). */
  protected onNameTouch(event: TouchEvent, row: EmployeeRow, mode: 'now' | 'hold'): void {
    if (!this.teamDraggable()) return;
    this.startTouch(event, { team: row, label: this.shortName(row.employeeName), mode });
  }

  /** A finger went down on a name placed in a day box: press a moment, then drag it to another box. */
  protected onChipTouch(event: TouchEvent, row: EmployeeRow, dayIndex: number): void {
    if (this.teamPick() || !this.canDrag(row.days[dayIndex])) return;
    this.startTouch(event, { cell: { row, dayIndex }, label: this.shortName(row.employeeName), mode: 'hold' });
  }

  private startTouch(event: TouchEvent, src: { team?: EmployeeRow; cell?: { row: EmployeeRow; dayIndex: number }; label: string; mode: 'now' | 'hold' }): void {
    if (event.touches.length !== 1 || this.working()) return;
    this.endTouch();
    const t = event.touches[0];
    this.touchDrag = { ...src, startX: t.clientX, startY: t.clientY, x: t.clientX, y: t.clientY, active: false };
    document.addEventListener('touchmove', this.onTouchMove, { passive: false });
    document.addEventListener('touchend', this.onTouchEnd, { passive: false });
    document.addEventListener('touchcancel', this.onTouchEnd, { passive: false });
    if (src.mode === 'hold') {
      this.touchDrag.timer = setTimeout(() => this.liftOff(), 260);
    }
  }

  /** The drag really starts: the name lifts off and the boxes it can go to light up. */
  private liftOff(): void {
    const d = this.touchDrag;
    if (!d || d.active) return;
    d.active = true;
    this.teamPick.set(null);
    if (d.team) this.teamDrag.set(d.team);
    else if (d.cell) this.drag.set(d.cell);
    this.fingerDragging.set(true);
    const ghost = document.createElement('div');
    ghost.className = 'touch-ghost';
    ghost.textContent = d.label;
    document.body.appendChild(ghost);
    d.ghost = ghost;
    this.placeGhost();
    try {
      navigator.vibrate?.(12);
    } catch {
      // No vibration on this device.
    }
    // Near an edge, the page (or the week table) follows the finger.
    this.startAutoScroll(d.x, d.y);
  }

  private placeGhost(): void {
    const d = this.touchDrag;
    if (d?.ghost) d.ghost.style.transform = `translate(${d.x}px, ${d.y}px) translate(-50%, -125%)`;
  }

  private touchMove(ev: TouchEvent): void {
    const d = this.touchDrag;
    const t = ev.touches[0];
    if (!d || !t) return;
    d.x = t.clientX;
    d.y = t.clientY;
    if (!d.active) {
      const dx = d.x - d.startX;
      const dy = d.y - d.startY;
      if (Math.hypot(dx, dy) < 8) return;
      if (d.mode === 'now' && Math.abs(dy) >= Math.abs(dx)) {
        this.liftOff();
      } else {
        // Sideways in the tray, or moving before the press took: that's scrolling.
        this.endTouch();
        return;
      }
    }
    ev.preventDefault();
    this.placeGhost();
    if (this.autoScroll) {
      this.autoScroll.x = d.x;
      this.autoScroll.y = d.y;
    }
    this.dropKey.set(this.touchTarget()?.key ?? null);
  }

  /** The day box under the finger that would take the drop, if any. */
  private touchTarget(): { key: string; kind: 'store' | 'off'; storeId: number | null; day: number } | null {
    const d = this.touchDrag;
    if (!d) return null;
    const el = document.elementFromPoint(d.x, d.y)?.closest<HTMLElement>('[data-drop]');
    if (!el) return null;
    const day = Number(el.dataset['day']);
    if (el.dataset['drop'] === 'off') {
      return this.canDropOnOff(day) ? { key: 'so' + day, kind: 'off', storeId: null, day } : null;
    }
    const storeId = Number(el.dataset['store']);
    return this.canDropOnStoreCell(storeId, day) ? { key: 'ss' + storeId + '-' + day, kind: 'store', storeId, day } : null;
  }

  private touchEnd(ev: TouchEvent): void {
    const d = this.touchDrag;
    if (!d) return;
    const target = d.active && ev.type === 'touchend' ? this.touchTarget() : null;
    const wasActive = d.active;
    if (wasActive && ev.cancelable) ev.preventDefault(); // no tap after a drag
    this.endTouch(!!target);
    if (target?.kind === 'store') void this.dropOnStoreCell(target.storeId, target.day);
    else if (target?.kind === 'off') void this.dropOnOff(target.day);
  }

  /** Puts everything back. With a drop coming, what's being dragged is left for it to read (it clears it itself). */
  private endTouch(dropComing = false): void {
    const d = this.touchDrag;
    document.removeEventListener('touchmove', this.onTouchMove);
    document.removeEventListener('touchend', this.onTouchEnd);
    document.removeEventListener('touchcancel', this.onTouchEnd);
    if (!d) return;
    clearTimeout(d.timer);
    this.stopAutoScroll();
    d.ghost?.remove();
    this.touchDrag = null;
    this.fingerDragging.set(false);
    if (d.active && !dropComing) {
      this.onTeamDragEnd();
      this.onDragEnd();
    }
    this.dropKey.set(null);
  }

  /** Their day off this week is the holiday (nothing to ask for): said on their name in "Not requested". */
  protected readonly holidayPeople = computed(
    () => new Set((this.requestStatus()?.holidayOnly ?? []).map((p) => p.employeeId)),
  );

  /**
   * A tap on a name in a day box: opens that day to edit. With someone picked, the tap is for the box instead (it
   * places the picked person there), so a full box is as easy to tap as an empty one.
   */
  protected onChipClick(event: Event, row: EmployeeRow, dayIndex: number): void {
    if (this.teamPick()) return;
    event.stopPropagation();
    this.openCell(row, dayIndex);
  }

  /** The "open to work here" lists in the By store view can be folded away (remembered). */
  protected readonly storeTeamsOpen = signal(readFlag(STORE_TEAMS_KEY, true));

  protected toggleStoreTeams(): void {
    this.storeTeamsOpen.update((v) => !v);
    saveFlag(STORE_TEAMS_KEY, this.storeTeamsOpen());
  }

  // ---------- Requested / not requested, on top of every tab ----------

  /** Who asked for their days off this week and who didn't, for the strip above the schedule. */
  protected readonly requestGroups = computed<RequestGroup[]>(() => {
    const rs = this.requestStatus();
    if (!rs || rs.total === 0) return [];
    // "Requested" is only people who asked for a day themselves, with only the days they asked for. Someone whose
    // day off was given by a manager (nothing asked) is listed apart.
    const withDays = [...rs.others, ...rs.fewer];
    const asked = withDays.filter((p) => (p.askedDates ?? p.dates).length > 0)
      .map((p) => ({ ...p, dates: p.askedDates ?? p.dates }));
    const given = withDays.filter((p) => (p.askedDates ?? p.dates).length === 0);
    const groups: RequestGroup[] = [
      { key: 'yes', title: 'Requested', icon: 'bi-check-circle-fill', people: this.az(asked) },
      { key: 'given', title: 'Given by manager', icon: 'bi-person-check-fill', people: this.az(given) },
      { key: 'regular', title: 'Regular day', icon: 'bi-arrow-repeat', people: this.az(rs.regular) },
      // Everyone who hasn't asked, including people whose day off this week is the holiday (marked as such).
      { key: 'no', title: 'Not requested', icon: 'bi-exclamation-circle-fill',
        people: this.az([...rs.missing, ...rs.reserved, ...(rs.holidayOnly ?? [])]) },
      { key: 'denied', title: 'Turned down', icon: 'bi-x-octagon-fill', people: this.az(rs.denied) },
      { key: 'full', title: 'All 7 days', icon: 'bi-calendar-week', people: this.az(rs.fullWeek) },
    ];
    // Requested and Not requested always show (even at 0); the others only when someone is in them.
    return groups.filter((g) => g.key === 'yes' || g.key === 'no' || g.people.length > 0);
  });
  /** The names under the numbers can be folded away (remembered). */
  protected readonly requestNamesOpen = signal(readFlag(REQUEST_NAMES_KEY, true));

  protected toggleRequestNames(): void {
    this.requestNamesOpen.update((v) => !v);
    saveFlag(REQUEST_NAMES_KEY, this.requestNamesOpen());
  }

  /** There is at least one Operations person working this week (the By store view gets an Operations row). */
  protected readonly hasOps = computed(() => this.storeView().ops.some((list) => list.length > 0));

  // ---------- Operations (no store): each day is Work or Off, with the stores they go to and a task list ----------

  /** The Operations day open in its dialog. */
  protected readonly opsDay = signal<{ employeeId: number; dayIndex: number } | null>(null);
  protected opsType: 'WORK' | 'OFF' = 'WORK';
  /** The day's plan inside the dialog: stores, and the task list for the people who make the schedule. */
  private readonly opsPlan = viewChild(OpsDayPlan);
  /** The plan has loaded, so the day can be saved. */
  protected readonly opsPlanReady = computed(() => this.opsPlan()?.ready() ?? true);
  protected readonly isRoamingRole = isRoamingRole;
  protected readonly visitsLabel = visitsLabel;

  /** What an Operations work day says: just Work, or the stores they go to. */
  protected opsLabel(cell: DayCell): string {
    const names = visitNames(cell);
    return names.length ? `Work · ${names.join(', ')}` : 'Work';
  }

  /** That day, re-read from the latest schedule. */
  protected readonly opsCell = computed(() => {
    const o = this.opsDay();
    const row = o && this.schedule()?.rows.find((r) => r.employeeId === o.employeeId);
    return o && row ? { row, cell: row.days[o.dayIndex] } : null;
  });

  /**
   * Who can mark a store visit on an Operations work day: a manager or admin (draft or published), and the person
   * themselves once the week is published.
   */
  protected canVisit(row: EmployeeRow, cell: DayCell): boolean {
    const s = this.schedule();
    if (!s || !row.storeless || cell.type !== 'WORK') return false;
    return this.canEdit() || (s.status === 'PUBLISHED' && (this.canChange() || row.employeeId === this.auth.user()?.id));
  }

  /** A cell that does something when clicked. */
  protected canOpen(row: EmployeeRow, cell: DayCell): boolean {
    return this.canEdit() || this.canRevoke(cell) || this.canVisit(row, cell) || this.canPropose();
  }

  /** People brought in from other areas, one line each, shown under the team on the schedule. */
  protected readonly guests = computed(() => {
    const s = this.schedule();
    return s ? guestRows(s) : [];
  });

  // ---------- Changed after publishing: marked for everyone ----------

  /** Days that read differently from when the week was first published, plus people brought in since. */
  protected readonly changedCount = computed(() => {
    const s = this.schedule();
    if (!s) return 0;
    return s.rows.reduce((n, r) => n + r.days.filter((c) => !!c.changedFrom).length, 0)
      + (s.borrowed ?? []).filter((b) => b.addedAfterPublish).length;
  });

  /** Each change since the week was first published: who, which day, what it was and what it is now. */
  protected readonly changes = computed(() => {
    const s = this.schedule();
    if (!s) return [];
    const me = this.auth.user()?.id;
    const out: { key: string; name: string; mine: boolean; date: string; was: string | null; now: string }[] = [];
    for (const r of s.rows) {
      for (const c of r.days) {
        if (!c.changedFrom) continue;
        out.push({
          key: r.employeeId + '|' + c.date,
          name: r.employeeName,
          mine: r.employeeId === me,
          date: c.date,
          was: c.changedFrom,
          now: c.type === 'WORK' ? (c.storeName ?? 'Work') : 'Off',
        });
      }
    }
    for (const b of s.borrowed ?? []) {
      if (!b.addedAfterPublish) continue;
      out.push({ key: 'b' + b.id, name: b.employeeName, mine: b.employeeId === me, date: b.date, was: null, now: b.storeName + ' · brought in' });
    }
    // Their own changes first, then day by day.
    return out.sort((a, b) => Number(b.mine) - Number(a.mine) || a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  });
  protected readonly changesOpen = signal(true);

  // ---------- Bringing someone in from another area for a day (Market Managers and admins; rare) ----------

  /**
   * Who can bring someone in from another area, on a week that isn't over: admins, Market Managers and the area's
   * managers (universal floaters are listed first).
   */
  protected readonly canBorrow = computed(
    () => this.auth.canManage() && !!this.schedule() && addDays(this.weekStart(), 6) >= today(),
  );
  protected readonly borrowOpen = signal(false);
  protected borrowDate = '';
  protected borrowStoreId: number | null = null;
  protected borrowEmployeeId: number | null = null;
  protected readonly borrowCandidates = signal<BorrowCandidate[]>([]);
  protected readonly borrowLoading = signal(false);
  /** Narrows the list: name, NTID or phone. */
  protected readonly borrowSearch = signal('');
  /** The people to pick from: working first, then people who are off (they can be brought in too); someone covering elsewhere can't be picked. */
  protected readonly borrowShown = computed(() => {
    const q = this.borrowSearch();
    return this.borrowCandidates().filter((c) => matchesPerson(q, c.employeeName, c.employeeCode, c.phone));
  });
  protected readonly borrowAvailable = computed(() => this.borrowCandidates().filter((c) => this.canCome(c) && c.day !== 'OFF').length);
  protected readonly borrowOff = computed(() => this.borrowCandidates().filter((c) => this.canCome(c) && c.day === 'OFF').length);

  /** Can be brought in that day: anyone not already covering another store, someone who is off at home too. */
  protected canCome(c: BorrowCandidate): boolean {
    return !c.alreadyBorrowed;
  }

  /** In a word, how someone stands that day. */
  protected borrowState(c: BorrowCandidate): string {
    if (c.alreadyBorrowed) return 'Covering elsewhere';
    if (c.day === 'OFF') return 'Off that day';
    return 'Available';
  }

  /** The person picked in the dialog is off at home that day (the schedule maker is told before bringing them in). */
  protected readonly borrowPickedOff = (): boolean =>
    this.borrowCandidates().some((c) => c.employeeId === this.borrowEmployeeId && c.day === 'OFF');

  /** The days of the week still to come. */
  protected readonly borrowDays = computed(() => (this.schedule()?.dates ?? []).filter((d) => d >= today()));

  /** Opens the dialog, on a short store's day when there is one. */
  protected openBorrow(): void {
    const s = this.schedule();
    if (!s) return;
    const gap = s.coverageGaps.find((g) => g.date >= today());
    this.borrowDate = gap?.date ?? this.borrowDays()[0] ?? s.dates[0];
    this.borrowStoreId = gap?.storeId ?? s.stores[0]?.id ?? null;
    this.borrowSearch.set('');
    this.borrowOpen.set(true);
    this.loadBorrowCandidates();
  }

  protected loadBorrowCandidates(): void {
    const areaId = this.areaId();
    if (areaId == null || !this.borrowDate) return;
    const date = this.borrowDate;
    this.borrowEmployeeId = null;
    this.borrowLoading.set(true);
    this.api.borrowCandidates(areaId, date).subscribe({
      next: (list) => {
        if (this.borrowDate === date) this.borrowCandidates.set(list);
        this.borrowLoading.set(false);
      },
      error: () => this.borrowLoading.set(false),
    });
  }

  protected borrow(): void {
    const s = this.schedule();
    if (!s || this.borrowEmployeeId == null || this.borrowStoreId == null || this.working()) return;
    this.working.set(true);
    this.api.borrowForDay(s.id, this.borrowEmployeeId, this.borrowDate, this.borrowStoreId).subscribe({
      next: (r) => {
        this.schedule.set(r);
        this.working.set(false);
        this.borrowOpen.set(false);
        this.toast.success('Added for that day.');
      },
      error: () => this.working.set(false),
    });
  }

  protected async sendBack(b: BorrowedShift): Promise<void> {
    const sure = await this.confirm.ask({
      title: `Send ${b.employeeName} back?`,
      message: `${formatDay(b.date, { weekday: 'long', month: 'short', day: 'numeric' })} · ${b.storeName}`,
      confirmText: 'Send back',
      tone: 'danger',
    });
    if (!sure) return;
    this.api.sendBorrowedBack(b.id).subscribe({ next: () => this.load() });
  }

  // ---------- Area Managers: propose changes on the schedule (a draft sent to the manager) ----------
  // They can't change the schedule. Tapping a day adds a proposed change to their draft; sending it puts the whole
  // draft in front of the area's manager, who applies it or declines.

  /** The draft being put together: one proposed change per person and day. */
  protected readonly proposal = signal<ProposedChange[]>([]);
  /** The day open in the "propose" dialog. */
  protected readonly proposing = signal<{ row: EmployeeRow; dayIndex: number } | null>(null);
  protected proposeType: 'WORK' | 'OFF' = 'OFF';
  protected proposeStoreId: number | null = null;
  protected proposalNote = '';
  protected readonly sendingProposal = signal(false);

  /** Area Managers propose on a week that is made and not over. */
  protected readonly canPropose = computed(
    () => this.auth.isAreaManager() && !!this.schedule() && addDays(this.weekStart(), 6) >= today(),
  );

  protected proposedFor(row: EmployeeRow, cell: DayCell): ProposedChange | undefined {
    return this.proposal().find((c) => c.employeeId === row.employeeId && c.date === cell.date);
  }

  private openPropose(row: EmployeeRow, dayIndex: number): void {
    const cell = row.days[dayIndex];
    const existing = this.proposedFor(row, cell);
    // Start from the opposite of what the day has now: that's the usual ask.
    this.proposeType = existing ? existing.type : cell.type === 'WORK' ? 'OFF' : 'WORK';
    this.proposeStoreId = existing ? existing.storeId : row.storeless ? null : (cell.storeId ?? row.homeStoreId ?? null);
    this.proposing.set({ row, dayIndex });
  }

  /** The day as it is now, in a word. */
  protected proposeNow(): string {
    const p = this.proposing();
    if (!p) return '';
    const cell = p.row.days[p.dayIndex];
    if (cell.type !== 'WORK') return 'Off';
    return cell.storeName ?? (visitNames(cell).length ? `Visit ${visitNames(cell).join(', ')}` : 'Work');
  }

  protected addProposed(): void {
    const p = this.proposing();
    const s = this.schedule();
    if (!p || !s) return;
    const cell = p.row.days[p.dayIndex];
    const store = this.proposeType === 'WORK' ? s.stores.find((st) => st.id === this.proposeStoreId) : undefined;
    const change: ProposedChange = {
      employeeId: p.row.employeeId,
      employeeName: p.row.employeeName,
      date: cell.date,
      type: this.proposeType,
      storeId: store?.id ?? null,
      label: this.proposeType === 'OFF' ? 'Off' : store ? (p.row.storeless ? `Visit ${store.name}` : store.name) : 'Work',
    };
    this.proposal.update((list) => [
      ...list.filter((c) => !(c.employeeId === change.employeeId && c.date === change.date)),
      change,
    ]);
    this.proposing.set(null);
  }

  protected removeProposed(c?: ProposedChange): void {
    const p = this.proposing();
    const target = c ?? (p ? this.proposedFor(p.row, p.row.days[p.dayIndex]) : undefined);
    if (target) this.proposal.update((list) => list.filter((x) => x !== target));
    this.proposing.set(null);
  }

  protected clearProposal(): void {
    this.proposal.set([]);
    this.proposalNote = '';
  }

  /** Sends the draft to the area's manager. Nothing on the schedule changes until they apply it. */
  protected sendProposal(): void {
    const changes = this.proposal();
    if (!changes.length || this.sendingProposal()) return;
    this.sendingProposal.set(true);
    this.api
      .createChangeRequest({
        weekStart: this.weekStart(),
        workDate: changes.length === 1 ? changes[0].date : null,
        message: this.proposalNote.trim() || null,
        changes: changes.map((c) => ({ employeeId: c.employeeId, date: c.date, type: c.type, storeId: c.storeId })),
      })
      .subscribe({
        next: () => {
          this.sendingProposal.set(false);
          this.clearProposal();
          this.toast.success('Draft sent to your manager.');
        },
        error: () => this.sendingProposal.set(false),
      });
  }

  protected saveOpsDay(): void {
    const s = this.schedule();
    const o = this.opsCell();
    if (!s || !o) return;
    const typeChanged = this.canEdit() && (this.opsType === 'WORK') !== (o.cell.type === 'WORK');
    // The stores and tasks of the day: kept apart from the schedule, so a published week stays published.
    const plan = this.opsType === 'WORK' ? (this.opsPlan()?.value() ?? null) : null;
    if (!typeChanged && !plan) {
      this.opsDay.set(null);
      return;
    }
    const areaId = s.areaId;
    const week = this.weekStart();
    this.working.set(true);
    (typeChanged ? this.api.updateScheduleEntry(s.id, o.cell.entryId, this.opsType, null) : of(s))
      .pipe(
        switchMap((r) =>
          plan
            ? this.api
                .saveOpsDay(o.row.employeeId, o.cell.date, plan)
                .pipe(switchMap(() => this.fetchSchedule(areaId, week)))
            : of(r),
        ),
      )
      .subscribe({
        next: (r) => {
          if (r && this.areaId() === areaId && this.weekStart() === week) this.schedule.set(r);
          this.working.set(false);
          this.opsDay.set(null);
          this.toast.success('Day saved.');
        },
        error: () => this.working.set(false),
      });
  }

  /** "Maria Garcia" → "Maria G." for the compact store view. */
  protected shortName(name: string): string {
    const parts = name.trim().split(/\s+/);
    return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
  }

  /** A store cell accepts a work day (moved there). Someone who is off can't be dropped onto a store to work. */
  protected canDropOnStoreCell(storeId: number | null, dayIndex: number): boolean {
    const t = this.teamDrag();
    if (t) {
      // A name from the team list: placed at this store that day.
      const c = t.days[dayIndex];
      const closed = !!this.schedule()?.storeCoverage.find((x) => x.storeId === storeId)?.dailyHours[dayIndex]?.closed;
      return storeId !== null && !closed && !(c.type === 'WORK' && c.storeId === storeId);
    }
    return this.canDropOnStore(storeId, dayIndex);
  }

  /** The "Off" row: that person gets the day off (a name from the team list, or a day moved down on the same day). */
  protected canDropOnOff(dayIndex: number): boolean {
    const t = this.teamDrag();
    if (t) {
      return t.days[dayIndex].type !== 'OFF' && t.days[dayIndex].type !== 'REQUESTED_OFF';
    }
    const d = this.drag();
    return !!d && d.dayIndex === dayIndex
      && (d.row.days[dayIndex].type === 'WORK' || (this.isHandDraft() && d.row.days[dayIndex].type === 'UNSET'));
  }

  /** Over a person in the store view: swap with them if allowed, otherwise let the cell underneath decide. */
  protected onPersonDragOver(event: DragEvent, row: EmployeeRow, dayIndex: number): void {
    if (this.canDropOnPerson(row, dayIndex)) {
      event.stopPropagation();
      this.onDragOver(event, 'sp' + row.employeeId + '-' + dayIndex, true);
    }
  }

  protected async onPersonDrop(event: DragEvent, row: EmployeeRow, dayIndex: number): Promise<void> {
    if (this.canDropOnPerson(row, dayIndex)) {
      event.stopPropagation();
      await this.onDropOnPerson(event, row, dayIndex);
    }
  }

  protected async onDropOnStoreCell(event: DragEvent, storeId: number | null, dayIndex: number): Promise<void> {
    event.preventDefault();
    await this.dropOnStoreCell(storeId, dayIndex);
  }

  /** What was being dragged (a name from a list, or a placed day) lands on that store's day. */
  private async dropOnStoreCell(storeId: number | null, dayIndex: number): Promise<void> {
    const t = this.teamDrag();
    if (t) {
      const ok = this.canDropOnStoreCell(storeId, dayIndex);
      this.onTeamDragEnd();
      this.onDragEnd();
      if (ok && storeId !== null) this.setDay(t, dayIndex, 'WORK', storeId);
      return;
    }
    const d = this.drag();
    const ok = this.canDropOnStoreCell(storeId, dayIndex);
    this.onDragEnd();
    if (!d || !ok || storeId === null) {
      return;
    }
    await this.exchangeDays(d.row, d.dayIndex, d.row, dayIndex, storeId);
  }

  protected async onDropOnOff(event: DragEvent, dayIndex: number): Promise<void> {
    event.preventDefault();
    await this.dropOnOff(dayIndex);
  }

  /** What was being dragged lands on the Off row of that day. */
  private async dropOnOff(dayIndex: number): Promise<void> {
    const t = this.teamDrag();
    const d = this.drag();
    const ok = this.canDropOnOff(dayIndex);
    this.onTeamDragEnd();
    this.onDragEnd();
    if (!ok) return;
    if (t) {
      this.setDay(t, dayIndex, 'OFF', null);
    } else if (d && this.isHandDraft()) {
      // Drafts: straight to Off, nothing to confirm (nothing is recorded until it's published).
      this.setDay(d.row, dayIndex, 'OFF', null);
    } else if (d) {
      await this.setDayOff(d.row, dayIndex);
    }
  }

  /** A tap on a store's day (or the Off row) with a name picked from the team list. */
  protected tapCell(dayIndex: number, storeId: number | null, off = false): void {
    const t = this.teamPick();
    if (!t || !this.canEdit()) return;
    if (off) {
      if (this.canOffFromTeam(t, dayIndex)) this.setDay(t, dayIndex, 'OFF', null);
    } else if (storeId !== null) {
      this.setDay(t, dayIndex, 'WORK', storeId);
    }
  }

  private canOffFromTeam(row: EmployeeRow, dayIndex: number): boolean {
    const type = row.days[dayIndex].type;
    return type !== 'OFF' && type !== 'REQUESTED_OFF';
  }

  /** Sets one day for someone on this tab (a store, Off, or empty), using the latest copy of their week. */
  private setDay(row: EmployeeRow, dayIndex: number, type: 'WORK' | 'OFF' | 'UNSET', storeId: number | null): void {
    const s = this.schedule();
    const fresh = s?.rows.find((r) => r.employeeId === row.employeeId);
    const cell = fresh?.days[dayIndex];
    if (!s || !cell || this.working()) return;
    if (cell.type === type && (type !== 'WORK' || cell.storeId === storeId)) return;
    this.working.set(true);
    this.api.updateScheduleEntry(s.id, cell.entryId, type, storeId).subscribe({
      next: (res) => {
        this.schedule.set(res);
        this.working.set(false);
        this.loadDrafts();
        const next = res.rows.find((r) => r.employeeId === row.employeeId);
        if (this.teamPick() && next) this.teamPick.set(next);
      },
      error: () => this.working.set(false),
    });
  }

  /** Gives someone the day off (one less work day for them). */
  private async setDayOff(row: EmployeeRow, dayIndex: number): Promise<void> {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const first = row.employeeName.split(' ')[0];
    const day = formatDay(s.dates[dayIndex], { weekday: 'long', month: 'short', day: 'numeric' });
    const notes = [`${first} would work ${row.scheduledWorkDays - 1} days this week (usually ${row.expectedWorkDays}).`];
    const date = s.dates[dayIndex];
    const sameStoreOff = s.rows.filter(
      (x) =>
        x.employeeId !== row.employeeId &&
        row.homeStoreId != null &&
        x.homeStoreId === row.homeStoreId &&
        x.days.find((c) => c.date === date)?.type !== 'WORK',
    );
    if (sameStoreOff.length) {
      notes.push(
        `${sameStoreOff.map((x) => x.employeeName.split(' ')[0]).join(', ')} from ${row.homeStoreName} ${sameStoreOff.length > 1 ? 'are' : 'is'} already off that day.`,
      );
    }
    const ok = await this.confirm.ask({
      title: `Give ${first} ${day} off?`,
      message: 'They come off the schedule for that day.',
      icon: 'bi-calendar-x',
      tone: 'warning',
      notes,
      confirmText: 'Give the day off',
    });
    if (!ok) {
      return;
    }
    this.run(this.api.updateScheduleEntry(s.id, row.days[dayIndex].entryId, 'OFF', null), `${first} is off on ${day}.`);
  }

  // ---------- Sub areas (big areas only): one schedule for the area, read group by group ----------

  /** Sub area filter: a sub area's id, 0 = people and stores with none, null = the whole area. */
  protected readonly subAreaFilter = signal<number | null>(null);

  /** The filter, ignored when this area doesn't have that sub area (e.g. after switching area). */
  protected readonly activeSubArea = computed(() => {
    const subs = this.schedule()?.subAreas ?? [];
    const f = this.subAreaFilter();
    return subs.length > 0 && (f === 0 || subs.some((x) => x.id === f)) ? f : null;
  });

  /** Each store's sub area. */
  private readonly storeSubAreas = computed(
    () => new Map((this.schedule()?.stores ?? []).map((st) => [st.id, st.subAreaId ?? null] as const)),
  );

  /** Working that day at a store of another sub area than their own (people do get swapped across sub areas). */
  protected outOfSubArea(row: EmployeeRow, cell: DayCell): boolean {
    if (row.subAreaId == null || cell.type !== 'WORK' || cell.storeId == null) return false;
    const sub = this.storeSubAreas().get(cell.storeId);
    return sub != null && sub !== row.subAreaId;
  }

  /**
   * Everyone on the week: managers first, then employees, then trainees; A to Z within each. In an area split into
   * sub areas, people are listed sub area by sub area (managers with none on top, floaters last).
   */
  protected readonly visibleRows = computed(() => {
    const s = this.schedule();
    const rows = s?.rows ?? [];
    const store = this.storeFilter();
    const sub = this.activeSubArea();
    const subOf = this.storeSubAreas();
    const q = this.personSearch();
    return sortRows(
      s ?? {},
      rows.filter(
        (r) =>
          (store == null || r.days.some((c) => c.type === 'WORK' && c.storeId === store)) &&
          // A sub area shows its own people and anyone working at one of its stores that week.
          (sub == null ||
            (r.subAreaId ?? 0) === sub ||
            (sub !== 0 && r.days.some((c) => c.type === 'WORK' && c.storeId != null && subOf.get(c.storeId) === sub))) &&
          matchesSearch(q, r.employeeName, r.employeeCode),
      ),
    );
  });

  /**
   * The sub area groups of the rows on screen (empty when the area isn't split): the heading above the first row of
   * each group, which group every row is in, and how many of the group work each day.
   */
  protected readonly rowGroups = computed(() => {
    const rows = this.visibleRows();
    const heads = subAreaHeads(this.schedule() ?? {}, rows);
    const groupOf = new Map<number, string>();
    const working = new Map<string, number[]>();
    let current = '';
    for (const r of rows) {
      const head = heads.get(r.employeeId);
      if (head) {
        current = head.name;
        working.set(current, r.days.map(() => 0));
      }
      groupOf.set(r.employeeId, current);
      const w = working.get(current);
      if (w) {
        r.days.forEach((c, i) => {
          if (c.type === 'WORK') w[i]++;
        });
      }
    }
    return { heads, groupOf, working };
  });

  /** Sub area groups folded away on the By employee view (by heading). */
  protected readonly collapsedGroups = signal<ReadonlySet<string>>(new Set());

  protected toggleGroup(name: string): void {
    this.collapsedGroups.update((set) => {
      const next = new Set(set);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  /** A row whose sub area group is folded (never while searching for someone). */
  protected rowHidden(row: EmployeeRow): boolean {
    const group = this.rowGroups().groupOf.get(row.employeeId);
    return !!group && this.personSearch().trim() === '' && this.collapsedGroups().has(group);
  }

  /** The sub area pills above the grid: each sub area and the floaters, with how many people each has this week. */
  protected readonly subAreaPills = computed(() => {
    const s = this.schedule();
    const subs = s?.subAreas ?? [];
    if (!s || subs.length === 0) return [];
    const count = (id: number) => s.rows.filter((r) => (r.subAreaId ?? 0) === id).length;
    return [
      ...subs.map((x) => ({ id: x.id, name: x.name, count: count(x.id) })),
      { id: 0, name: 'Floaters', count: s.rows.filter((r) => !subs.some((x) => x.id === r.subAreaId)).length },
    ];
  });

  /** Finds people on the grid by name, NTID or phone; in the By store view, others are dimmed. */
  protected readonly personSearch = signal('');

  protected isSearchMiss(row: EmployeeRow): boolean {
    const q = this.personSearch();
    return q.trim() !== '' && !matchesPerson(q, row.employeeName, row.employeeCode, row.phone);
  }

  protected readonly weekLabel = computed(() => formatWeekRange(this.weekStart()));
  protected readonly isDraft = computed(() => this.schedule()?.status === 'DRAFT');
  /** Managers and admins edit drafts; employees only ever see published weeks. */
  /** A week that has passed: managers need an admin to open it before changing anything. */
  protected readonly pastWeek = signal<PastWeekStatus | null>(null);
  protected readonly weekLocked = computed(() => this.pastWeek()?.locked === true);
  /** Managers and admins can change this week (it isn't over, or an admin opened it). */
  protected readonly canChange = computed(() => this.auth.canManage() && !this.weekLocked());
  protected readonly askingAccess = signal(false);
  protected readonly canEdit = computed(() => this.canChange() && this.isDraft());
  /** The signed-in person's own row, shown as a summary above the grid. */
  protected readonly myRow = computed(
    () => this.schedule()?.rows.find((r) => r.employeeId === this.auth.user()?.id) ?? null,
  );
  protected readonly selectedArea = computed(() => this.areas().find((a) => a.id === this.areaId()) ?? null);
  /** People scheduled for fewer days than usual (e.g. two approved days off). */
  protected readonly mismatchCount = computed(
    () => this.schedule()?.rows.filter((r) => !hasBlank(r) && r.scheduledWorkDays < r.expectedWorkDays).length ?? 0,
  );
  /** People working more days than usual: nobody has given them a day off yet this week. */
  protected readonly noDayOff = computed(
    () => this.schedule()?.rows.filter((r) => !hasBlank(r) && r.scheduledWorkDays > r.expectedWorkDays) ?? [],
  );

  protected noDayOffNames(): string {
    const names = this.noDayOff().map((r) => r.employeeName.split(' ')[0]);
    return names.length > 6 ? `${names.slice(0, 6).join(', ')} and ${names.length - 6} more` : names.join(', ');
  }

  // ---- Day-off requests on the schedule -------------------------------------------------------------
  protected readonly impactBadge = IMPACT_BADGE;
  /** Staffing check per pending request, by request id. */
  protected readonly requestImpacts = signal<Map<number, DayOffImpact>>(new Map());
  /** Request being approved or rejected (or -1 for "approve all"). */
  protected readonly deciding = signal<number | null>(null);
  private impactSeq = 0;
  /** Waiting for a decision: emergencies (reserved and regular days are handled by the system). */
  protected readonly reviewable = computed(
    () => this.schedule()?.requests.filter((r) => r.canReview && !r.reserved) ?? [],
  );
  /**
   * "Days off this week" follows the schedule: whenever the week changes on this page (a day edited, a swap, a day
   * off given or revoked, auto-fill), the working / needed numbers are fetched again.
   */
  private lastScheduleSeen: Schedule | null | undefined = undefined;
  private statusFetchedAt = 0;
  private glanceTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly refreshGlance = effect(() => {
    const s = this.schedule();
    const prev = this.lastScheduleSeen;
    this.lastScheduleSeen = s;
    // The first load and a change of week already fetch it (load()); only react to edits of the same week.
    if (prev && s && s !== prev && s.id === prev.id) {
      clearTimeout(this.glanceTimer);
      this.glanceTimer = setTimeout(() => {
        // Skip it if something else (a live update, a reload) just fetched it.
        if (Date.now() - this.statusFetchedAt > 600) this.loadRequestStatus();
      }, 250);
    }
  });

  /** The names under "Days off this week" (folded away by default to keep the page calm). */
  protected readonly glancePeople = signal(false);
  /** Days off employees asked for themselves. */
  protected readonly askedRequests = computed(() => this.schedule()?.requests.filter((r) => !r.reserved) ?? []);
  /** Regular days off (the same day every week, set by a manager), reserved for them and waiting for approval. */
  protected readonly regularRequests = computed(
    () => this.schedule()?.requests.filter((r) => r.reserved && r.regular) ?? [],
  );
  /** Days off the system is holding for people who didn't pick (still waiting for approval). */
  protected readonly reservedRequests = computed(
    () => this.schedule()?.requests.filter((r) => r.reserved && !r.regular) ?? [],
  );
  /** Reviewable requests whose check says they keep every store covered. */
  protected readonly fitCount = computed(
    () => this.reviewable().filter((r) => this.requestImpacts().get(r.id)?.level !== 'SHORT').length,
  );

  /** Re-checks staffing for every pending request whenever the week changes. */
  private readonly impactLoader = effect(() => {
    const requests = this.reviewable();
    const seq = ++this.impactSeq;
    this.requestImpacts.set(new Map());
    for (const r of requests) {
      this.api.dayOffImpact(r.id).subscribe({
        next: (impact) => {
          if (seq === this.impactSeq) this.requestImpacts.update((m) => new Map(m).set(r.id, impact));
        },
        error: () => undefined,
      });
    }
  });

  protected requestDay(r: WeekRequest): string {
    return formatDay(r.date, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  /** The store the person works at on the requested day, for the requests list. */
  protected requestStore(r: WeekRequest): string | null {
    const row = this.schedule()?.rows.find((x) => x.employeeId === r.employeeId);
    const cell = row?.days.find((c) => c.date === r.date);
    return cell?.type === 'WORK' ? cell.storeName : null;
  }

  protected async approveRequest(r: WeekRequest): Promise<void> {
    const when = formatDay(r.date, { weekday: 'long', month: 'short', day: 'numeric' });
    this.deciding.set(r.id);
    let impact = this.requestImpacts().get(r.id);
    if (!impact) {
      impact = await new Promise<DayOffImpact | undefined>((resolve) =>
        this.api.dayOffImpact(r.id).subscribe({ next: resolve, error: () => resolve(undefined) }),
      );
    }
    const card = impact ? approvalCard(impact) : { tone: 'success' as const, confirmText: 'Approve', notes: [] };
    const ok = await this.confirm.ask({
      title: `Approve ${r.employeeName.split(' ')[0]}'s day off?`,
      message: `${r.employeeName} asked for ${when} off${r.reason ? ` (“${r.reason}”)` : ''}.`,
      icon: 'bi-calendar-check',
      tone: card.tone,
      notes: card.notes,
      confirmText: card.confirmText,
    });
    if (!ok) {
      this.deciding.set(null);
      return;
    }
    this.api.approveDayOff(r.id).subscribe({
      next: (res) => {
        this.deciding.set(null);
        this.toast.success(res.scheduleUpdate ?? `Approved ${r.employeeName}'s day off.`);
        this.load();
      },
      error: () => this.deciding.set(null),
    });
  }

  protected async rejectRequest(r: WeekRequest): Promise<void> {
    const note = await this.confirm.askWithInput({
      title: 'Reject day off?',
      message: `${r.employeeName} asked for ${formatDay(r.date, { weekday: 'long', month: 'short', day: 'numeric' })} off.`,
      icon: 'bi-x-circle',
      tone: 'danger',
      input: { label: 'Reason (optional, shown to the employee)', placeholder: 'e.g. Short-staffed that day' },
      confirmText: 'Reject request',
    });
    if (note === null) {
      return;
    }
    this.deciding.set(r.id);
    this.api.rejectDayOff(r.id, note || undefined).subscribe({
      next: () => {
        this.deciding.set(null);
        this.toast.info(`Rejected ${r.employeeName}'s request. They keep working that day.`);
        this.load();
      },
      error: () => this.deciding.set(null),
    });
  }

  /** Approves every request that keeps the stores covered, checked one after another; the rest stay pending. */
  protected async approveAllThatFit(): Promise<void> {
    const list = this.reviewable();
    if (list.length === 0) {
      return;
    }
    const impacts = this.requestImpacts();
    const short = list.filter((r) => impacts.get(r.id)?.level === 'SHORT');
    const notes = list.slice(0, 8).map((r) => {
      const level = impacts.get(r.id)?.level;
      const tag = level === 'SHORT' ? ' (would leave a store short, stays pending)' : level === 'TIGHT' ? ' (no spare staff)' : '';
      return `${r.employeeName} · ${this.requestDay(r)}${r.emergency ? ' · emergency' : ''}${tag}`;
    });
    if (list.length > 8) notes.push(`…and ${list.length - 8} more.`);
    notes.push('Checked one at a time, earliest day first, so two people are never approved off when the stores can spare only one.');
    const ok = await this.confirm.ask({
      title: 'Approve all that fit?',
      message:
        short.length === 0
          ? `All ${list.length} request(s) this week keep every store at its minimum.`
          : `${list.length - short.length} of ${list.length} request(s) keep every store covered. The others stay pending for you to decide.`,
      icon: 'bi-check2-all',
      tone: 'success',
      notes,
      confirmText: 'Approve all that fit',
    });
    if (!ok) {
      return;
    }
    this.deciding.set(-1);
    this.api.approveManyDaysOff(list.map((r) => r.id), true).subscribe({
      next: (res) => {
        this.deciding.set(null);
        const n = res.approved.length;
        if (res.skipped.length === 0) {
          this.toast.success(`Approved ${n} day${n === 1 ? '' : 's'} off. The schedule is updated.`);
        } else {
          const names = res.skipped.map((x) => `${x.employeeName.split(' ')[0]} (${formatDay(x.date, { weekday: 'short' })})`);
          this.toast.info(`Approved ${n}. Left pending because a store would be short: ${names.join(', ')}.`);
        }
        this.load();
      },
      error: () => this.deciding.set(null),
    });
  }
  /** Number of work days the scheduler moved to another store to cover a minimum. */
  protected readonly autoMoves = computed(
    () => this.schedule()?.rows.reduce((n, r) => n + r.days.filter((c) => c.autoAssigned).length, 0) ?? 0,
  );
  protected readonly totalShifts = computed(
    () => this.schedule()?.dailyHeadCount.reduce((sum, n) => sum + n, 0) ?? 0,
  );

  ngOnInit(): void {
    // A drag in progress is put away when the page goes.
    this.destroyRef.onDestroy(() => {
      this.endTouch();
      this.stopAutoScroll();
    });
    this.live.on(['schedule', 'dayoff', 'people'], this.destroyRef, (change) => {
      if (this.busy()) {
        this.pendingRemote.set(change);
      } else {
        this.refreshFromRemote(change);
      }
    });
    const week = this.week();
    if (week && /^\d{4}-\d{2}-\d{2}$/.test(week)) {
      this.weekStart.set(this.clampWeek(weekStartOf(week)));
    }
    this.api.areas().subscribe((list) => {
      const active = list.filter((a) => a.active);
      this.areas.set(active);
      const requested = Number(this.area());
      const initial = active.find((a) => a.id === requested)
        ?? active.find((a) => a.id === this.auth.areaId()) ?? active[0];
      if (initial) {
        this.areaId.set(initial.id);
        this.load();
      }
    });
  }

  protected selectArea(id: number | null): void {
    this.areaId.set(id);
    this.load();
  }

  protected shiftWeek(weeks: number): void {
    this.weekStart.update((w) => this.clampWeek(addDays(w, weeks * 7)));
    this.load();
  }

  /** Employees see this week and the coming one only: no weeks gone by, nothing further ahead (the server checks too). */
  protected readonly twoWeeksOnly = computed(() => this.auth.isEmployee());

  private clampWeek(week: string): string {
    if (!this.twoWeeksOnly()) return week;
    const first = weekStartOf(today());
    const last = addDays(first, 7);
    return week < first ? first : week > last ? last : week;
  }

  protected goToThisWeek(): void {
    this.weekStart.set(weekStartOf(today()));
    this.load();
  }

  protected goToNextWeek(): void {
    this.weekStart.set(addDays(weekStartOf(today()), 7));
    this.load();
  }

  /** The upcoming week for managers and admins (this week's schedule is already made); this week for employees. */
  private defaultWeek(): string {
    const thisWeek = weekStartOf(today());
    return this.auth.canManage() ? addDays(thisWeek, 7) : thisWeek;
  }

  protected readonly isThisWeek = computed(() => this.weekStart() === weekStartOf(today()));
  protected readonly isNextWeek = computed(() => this.weekStart() === addDays(weekStartOf(today()), 7));

  // ---------- Working all 7 days ----------

  /** Who can be set to work all 7 days this week: everyone with a day off to take, not already on a 7-day week. */
  protected readonly fullWeekChoices = computed(() => {
    const rs = this.requestStatus();
    if (!rs) {
      return [];
    }
    return [...rs.missing, ...rs.denied, ...rs.fewer, ...rs.reserved, ...rs.others].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  });
  protected fullWeekPick: number | null = null;
  protected readonly fullWeekBusy = signal(false);

  /** On: they work every day of the week shown (their reserved days are released). Off: back to their usual days. */
  protected setFullWeek(employeeId: number | null, on: boolean): void {
    if (employeeId == null || this.fullWeekBusy()) {
      return;
    }
    const name =
      [...this.fullWeekChoices(), ...(this.requestStatus()?.fullWeek ?? [])].find((p) => p.employeeId === employeeId)
        ?.name ?? 'They';
    this.fullWeekBusy.set(true);
    this.api.setFullWeek(employeeId, this.weekStart(), on).subscribe({
      next: (status) => {
        this.fullWeekBusy.set(false);
        this.fullWeekPick = null;
        this.requestStatus.set(status);
        this.toast.success(
          on
            ? `${name} works all 7 days the week of ${this.weekLabel()}. Their system-assigned day off was released.`
            : `${name} is back to their usual days off that week.`,
        );
        if (this.schedule()?.status === 'DRAFT') {
          this.toast.info('Reset to add it.');
        }
      },
      error: () => this.fullWeekBusy.set(false),
    });
  }

  protected jumpTo(date: string): void {
    if (date) {
      this.weekStart.set(this.clampWeek(weekStartOf(date)));
      this.load();
    }
  }

  /**
   * Someone changed the schedule or a day-off request on another device: reload the week in place, keeping this
   * screen's filters, view and scroll position.
   */
  private refreshFromRemote(change: LiveChange): void {
    const areaId = this.areaId();
    if (areaId == null) return;
    const week = this.weekStart();
    this.loadRequestStatus();
    this.loadPastWeek();
    this.loadDrafts();
    const kind = this.tab();
    this.fetchSchedule(areaId, week).subscribe({
      next: (s) => {
        if (this.areaId() !== areaId || this.weekStart() !== week || this.tab() !== kind) return;
        this.schedule.set(s);
        if (change.topic !== 'resync') {
          this.remoteNote.set(change.byName ? `Updated just now by ${change.byName}` : 'Updated just now');
          clearTimeout(this.remoteNoteTimer);
          this.remoteNoteTimer = setTimeout(() => this.remoteNote.set(null), 6000);
        }
      },
    });
  }

  protected load(): void {
    const areaId = this.areaId();
    if (areaId == null) {
      return;
    }
    this.syncUrl();
    this.proposal.set([]);
    this.editing.set(null);
    this.storeFilter.set(null);
    this.personSearch.set('');
    this.loading.set(true);
    this.loadRequestStatus();
    this.loadPastWeek();
    this.placing.set(null);
    this.loadDrafts();
    const week = this.weekStart();
    const kind = this.tab();
    this.fetchSchedule(areaId, week).subscribe({
      next: (s) => {
        if (this.areaId() !== areaId || this.weekStart() !== week || this.tab() !== kind) return;
        this.schedule.set(s);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  // ---------- Tabs: the week's schedule, and drafts built by hand ----------

  /** The schedule's color key (hidden until asked for). */
  protected readonly legendOpen = signal(false);

  protected readonly tabs = SCHEDULE_TABS;
  /** Which of the week's schedules is shown. Employees only ever see the main one. */
  protected readonly tab = signal<ScheduleKind>(readScheduleTab());
  /** The week's schedules that exist (for the tab labels). */
  protected readonly drafts = signal<DraftSummary[]>([]);
  /** A draft a manager builds by hand is shown (not the main schedule). */
  protected readonly isHandDraft = computed(() => this.tab() !== 'MAIN' && this.auth.canManage());
  protected readonly currentTab = computed(() => SCHEDULE_TABS.find((t) => t.kind === this.tab()) ?? SCHEDULE_TABS[0]);

  /**
   * Once the week is published there is one schedule for everyone: the other tabs go away and only it is shown. It
   * stays that way while a published week is being changed (back in draft), so the changes are made, and marked, on
   * the schedule people already saw. The tabs come back when the week is reset or deleted.
   */
  protected readonly oneView = computed(() => {
    if (!this.auth.canManage()) return false;
    if (this.tab() === 'MAIN' && this.schedule()?.status === 'PUBLISHED') return true;
    const main = this.drafts().find((d) => d.kind === 'MAIN');
    return !!main && (main.status === 'PUBLISHED' || !!main.everPublished);
  });
  /** Changing a week that was published before (it is a draft again until it's published). */
  protected readonly editingPublished = computed(() => this.oneView() && this.schedule()?.status === 'DRAFT');

  private readonly keepOneView = effect(() => {
    if (this.oneView() && this.tab() !== 'MAIN') {
      untracked(() => this.setTab('MAIN'));
    }
  });
  /** Published, moved back to draft, reset: the tabs (or the single view) follow straight away. */
  private readonly followStatus = effect(() => {
    const s = this.schedule();
    const key = s ? s.id + s.status : '';
    if (key !== this.lastStatusKey) {
      this.lastStatusKey = key;
      untracked(() => this.loadDrafts());
    }
  });
  private lastStatusKey = '';

  /** Main schedule, or the draft of the tab shown. */
  private fetchSchedule(areaId: number, week: string) {
    if (this.tab() === 'SYSTEM' && this.auth.canManage()) return this.api.systemSchedule(areaId, week);
    return this.isHandDraft() ? this.api.scheduleDraft(this.tab(), areaId, week) : this.api.schedule(areaId, week);
  }

  private loadDrafts(): void {
    const areaId = this.areaId();
    if (areaId == null || !this.auth.canManage()) {
      this.drafts.set([]);
      return;
    }
    this.api.scheduleDrafts(areaId, this.weekStart()).subscribe({
      next: (list) => this.drafts.set(list),
      error: () => this.drafts.set([]),
    });
  }

  protected setTab(kind: ScheduleKind): void {
    if (kind === this.tab()) return;
    this.tab.set(kind);
    // The empty draft is laid out by store: drag (or tap) people into stores.
    if (kind === 'EMPTY' || kind === 'DAYS_OFF') this.view.set('stores');
    try {
      localStorage.setItem(SCHEDULE_TAB_KEY, kind);
    } catch {
      // Storage can be unavailable (private mode); the choice just isn't remembered.
    }
    this.schedule.set(null);
    this.load();
  }

  /** Under each tab's name: how far along it is. */
  protected tabStatus(kind: ScheduleKind): string {
    const d = this.drafts().find((x) => x.kind === kind);
    if (kind === 'SYSTEM') return d ? (d.saved ? 'Saved' : 'Up to date') : 'Not built';
    if (!d) return kind === 'MAIN' ? 'Not made yet' : 'Not started';
    if (kind === 'MAIN') return d.status === 'PUBLISHED' ? 'Published' : 'Draft';
    return d.blankDays > 0 ? `${d.blankDays} empty` : 'Ready';
  }

  protected tabDone(kind: ScheduleKind): boolean {
    const d = this.drafts().find((x) => x.kind === kind);
    return !!d && (kind === 'MAIN' ? d.status === 'PUBLISHED' : d.blankDays === 0);
  }

  /** Share of the week's days already decided in a draft (0–100). */
  protected readonly draftProgress = computed(() => {
    const s = this.schedule();
    if (!s) return 0;
    const total = s.rows.length * s.dates.length;
    return total ? Math.round(((total - (s.blankDays ?? 0)) / total) * 100) : 100;
  });

  /** Starts the draft of the tab shown. */
  protected startDraft(): void {
    const areaId = this.areaId();
    if (areaId == null || !this.isHandDraft()) return;
    this.working.set(true);
    this.api.createScheduleDraft(areaId, this.weekStart(), this.tab()).subscribe({
      next: (s) => {
        this.schedule.set(s);
        this.working.set(false);
        this.loadDrafts();
        if (this.auth.canManage()) this.view.set('stores');
        this.toast.success(this.tab() === 'EMPTY' ? 'Empty draft ready.' : 'Day-off draft ready.');
      },
      error: () => this.working.set(false),
    });
  }

  /** "Schedule by System": build it again from scratch (changes made there are lost). */
  protected async rebuildSystem(): Promise<void> {
    const areaId = this.areaId();
    if (areaId == null) return;
    const edited = (this.schedule()?.rows ?? []).some((r) => r.days.some((c) => c.manuallyEdited));
    if (edited) {
      const ok = await this.confirm.ask({
        title: 'Reset to the system\'s version?',
        message: 'Your changes here go. Other tabs aren\'t touched.',
        icon: 'bi-arrow-counterclockwise',
        tone: 'danger',
        confirmText: 'Reset',
      });
      if (!ok) return;
    }
    this.working.set(true);
    this.api.rebuildSystemSchedule(areaId, this.weekStart()).subscribe({
      next: (s) => {
        this.schedule.set(s);
        this.working.set(false);
        this.loadDrafts();
        this.toast.success('Reset to the system\'s version.');
      },
      error: () => this.working.set(false),
    });
  }

  /** Day-off draft: place every primary (or secondary) at their home store on their blank days. */
  protected fillRole(role: 'PRIMARY' | 'SECONDARY'): void {
    const s = this.schedule();
    if (!s) return;
    this.working.set(true);
    this.api.fillScheduleRole(s.id, role).subscribe({
      next: (res) => {
        this.schedule.set(res);
        this.working.set(false);
        this.loadDrafts();
        this.toast.success(role === 'PRIMARY' ? 'Primaries placed.' : 'Secondaries placed.');
      },
      error: () => this.working.set(false),
    });
  }

  /** "Schedule by System": days a manager or admin changed. */
  protected readonly editedCount = computed(
    () => (this.schedule()?.rows ?? []).reduce((n, r) => n + r.days.filter((c) => c.manuallyEdited).length, 0),
  );

  // ---------- Team list (drafts): place someone at a store for the whole week ----------

  /** The person picked from the team list, waiting for a store (tap a store, or drag onto it). */
  protected readonly teamPick = signal<EmployeeRow | null>(null);
  /** A name being dragged from the team list. */
  protected readonly teamDrag = signal<EmployeeRow | null>(null);

  /** Everyone, with how many of their work days are placed: primaries, then secondaries, then floaters. */
  protected readonly team = computed(() => {
    const s = this.schedule();
    if (!s) return [];
    const order = { PRIMARY: 0, SECONDARY: 1, FLOATER: 2 } as Record<string, number>;
    return [...s.rows]
      .sort((a, b) => (order[a.storeRole ?? 'FLOATER'] ?? 3) - (order[b.storeRole ?? 'FLOATER'] ?? 3)
        || a.employeeName.localeCompare(b.employeeName))
      .map((row) => ({
        row,
        placed: row.days.filter((c) => c.type === 'WORK').length,
        blank: row.days.filter((c) => c.type === 'UNSET').length,
      }));
  });

  /** The team list in three groups: primaries, secondaries, floaters (people still missing days first). */
  protected readonly teamGroups = computed(() => {
    const groups = [
      { role: 'PRIMARY', label: 'Primary' },
      { role: 'SECONDARY', label: 'Secondary' },
      { role: 'FLOATER', label: 'Floater' },
    ];
    return groups
      .map((g) => ({
        ...g,
        people: this.team()
          .filter((t) => (t.row.storeRole ?? 'FLOATER') === g.role)
          .sort((a, b) => Number(a.placed >= a.row.expectedWorkDays) - Number(b.placed >= b.row.expectedWorkDays)),
      }))
      .filter((g) => g.people.length > 0);
  });

  /** Work days still to place, across the team. */
  protected readonly teamShort = computed(() =>
    this.team().reduce((n, t) => n + Math.max(0, t.row.expectedWorkDays - t.placed), 0));

  /** The "changed by hand" dot: not on the hand-built drafts, where every day is placed by hand. */
  protected readonly showEdits = computed(() => this.tab() !== 'EMPTY' && this.tab() !== 'DAYS_OFF');

  protected pickFromTeam(row: EmployeeRow): void {
    this.teamPick.set(this.teamPick()?.employeeId === row.employeeId ? null : row);
  }

  protected onTeamDragStart(event: DragEvent, row: EmployeeRow): void {
    this.teamDrag.set(row);
    this.teamPick.set(null);
    event.dataTransfer?.setData('text/plain', String(row.employeeId));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  protected onTeamDragEnd(): void {
    this.teamDrag.set(null);
  }

  /** Over the list of names under the store (where a drag may have started): not a drop for the whole week. */
  private overStoreTeam(event: Event): boolean {
    return event.target instanceof Element && !!event.target.closest('.sb-team');
  }

  protected onStoreHeadDragOver(event: DragEvent): void {
    if (this.teamDrag() && !this.overStoreTeam(event)) event.preventDefault();
  }

  protected onStoreHeadDrop(event: DragEvent, storeId: number | null): void {
    event.preventDefault();
    const row = this.teamDrag();
    this.teamDrag.set(null);
    if (row && storeId != null && !this.overStoreTeam(event)) this.placeForWeek(row, storeId);
  }

  /** Puts the person at that store on every day they work (or that is still empty) this week. */
  protected placeForWeek(row: EmployeeRow, storeId: number): void {
    const s = this.schedule();
    if (!s || !this.canEdit()) return;
    this.working.set(true);
    this.api.moveForWeek(s.id, row.employeeId, storeId).subscribe({
      next: (res) => {
        this.schedule.set(res);
        this.working.set(false);
        this.teamPick.set(null);
        this.loadDrafts();
        const store = s.stores.find((x) => x.id === storeId)?.name ?? 'the store';
        this.toast.success(`${row.employeeName.split(' ')[0]} → ${store} for the week.`);
      },
      error: () => this.working.set(false),
    });
  }

  /** Drop a placed day back onto the team list: it goes back to empty (drafts only). */
  protected canDropOnBlank(): boolean {
    const d = this.drag();
    return !!d && this.isHandDraft() && this.tab() !== 'SYSTEM';
  }

  protected onDropOnBlank(event: DragEvent): void {
    event.preventDefault();
    const d = this.drag();
    const s = this.schedule();
    this.onDragEnd();
    if (!d || !s) return;
    const row = s.rows.find((r) => r.employeeId === d.row.employeeId);
    const cell = row?.days[d.dayIndex];
    if (!cell || cell.type === 'UNSET') return;
    this.working.set(true);
    this.api.updateScheduleEntry(s.id, cell.entryId, 'UNSET', null).subscribe({
      next: (res) => {
        this.schedule.set(res);
        this.working.set(false);
        this.loadDrafts();
      },
      error: () => this.working.set(false),
    });
  }

  /** Throws the draft away and starts it again (the main schedule isn't touched). */
  protected async startOver(): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Reset this draft?',
      message: `${this.currentTab().title} · ${this.weekLabel()} is cleared.`,
      icon: 'bi-arrow-counterclockwise',
      tone: 'danger',
      notes: ['Approved days off stay · other tabs aren\'t touched.'],
      confirmText: 'Reset',
    });
    if (ok) this.startDraft();
  }

  protected async deleteDraft(): Promise<void> {
    const s = this.schedule();
    if (!s || !this.isHandDraft()) return;
    const ok = await this.confirm.ask({
      title: 'Delete this draft?',
      message: `${this.currentTab().title} · ${this.weekLabel()}`,
      icon: 'bi-trash3',
      tone: 'danger',
      notes: ['Other tabs aren\'t touched.'],
      confirmText: 'Delete',
    });
    if (!ok) return;
    this.working.set(true);
    this.api.resetSchedule(s.id).subscribe({
      next: () => {
        this.working.set(false);
        this.schedule.set(null);
        this.loadDrafts();
        this.toast.success('Draft deleted.');
      },
      error: () => this.working.set(false),
    });
  }

  /** The system decides every empty day: days off first (same rules as Generate), then work at a store. */
  protected fillBlanks(): void {
    const s = this.schedule();
    if (!s) return;
    this.working.set(true);
    this.api.fillScheduleBlanks(s.id).subscribe({
      next: (updated) => {
        this.schedule.set(updated);
        this.working.set(false);
        this.loadDrafts();
        this.toast.success(updated.coverageGaps.length
          ? `Filled. ${updated.coverageGaps.length} store-day(s) are still short: not enough people that day.`
          : 'Filled. Every store has enough people.');
      },
      error: () => this.working.set(false),
    });
  }

  /** Publishes the draft: it becomes the week's schedule, and staff are told. */
  protected async publishDraft(): Promise<void> {
    const s = this.schedule();
    if (!s) return;
    if (s.blankDays) {
      this.toast.error(`${s.blankDays} day${s.blankDays === 1 ? ' is' : 's are'} still empty. Press "Fill the rest".`);
      return;
    }
    const notes: string[] = [];
    if (this.noDayOff().length > 0) {
      notes.push(`${this.noDayOff().length} people have no day off this week: ${this.noDayOffNames()}.`);
    }
    if (s.coverageGaps.length > 0) {
      notes.push(`${s.coverageGaps.length} store-day(s) below minimum.`);
    }
    const overRequests = s.rows.filter((r) => r.days.some((c) => c.type === 'WORK' && !!c.approvedRequestId));
    if (overRequests.length) {
      const names = overRequests.map((r) => r.employeeName.split(' ')[0]).join(', ');
      notes.push(`${names} will work on a day off they had approved. Publishing turns that day off down.`);
    }
    const main = this.drafts().find((d) => d.kind === 'MAIN');
    notes.push(main
      ? 'It replaces the week\'s current schedule' + (main.status === 'PUBLISHED' ? ' (only people whose days change are told).' : '.')
      : 'It becomes the week\'s schedule.');
    const ok = await this.confirm.ask({
      title: 'Publish this draft?',
      message: `All ${s.rows.length} staff see it.`,
      icon: 'bi-send-check',
      tone: notes.length > 1 ? 'warning' : 'primary',
      notes,
      confirmText: 'Publish',
    });
    if (!ok) return;
    this.working.set(true);
    this.api.publishSchedule(s.id).subscribe({
      next: (published) => {
        this.working.set(false);
        // Stay on this tab: it keeps its own copy. Staff now see it.
        this.loadDrafts();
        this.refreshFromRemote({ topic: 'resync' } as LiveChange);
        this.toast.success(`Published. Staff see it now (${published.rows.length} people).`);
      },
      error: () => this.working.set(false),
    });
  }

  // ---------- Picker for drafts built by hand: big store buttons, Off, Empty ----------

  protected readonly placing = signal<{ row: EmployeeRow; dayIndex: number } | null>(null);
  /** Also put them at that store on every other empty day of their week. */
  protected placeAll = false;

  /** The cell being placed, re-read from the latest schedule. */
  protected readonly placeCell = computed(() => {
    const p = this.placing();
    const row = p && this.schedule()?.rows.find((r) => r.employeeId === p.row.employeeId);
    return p && row ? { row, cell: row.days[p.dayIndex], dayIndex: p.dayIndex } : null;
  });

  /** Each store that day: open or closed, how many are there against its minimum, and whether it's their home. */
  protected readonly placeOptions = computed(() => {
    const p = this.placeCell();
    const s = this.schedule();
    if (!p || !s) return [];
    return s.stores.map((st) => {
      const c = s.storeCoverage.find((x) => x.storeId === st.id);
      const count = c?.dailyHeadCount[p.dayIndex] ?? 0;
      const min = c ? minOn(c, p.dayIndex) : 0;
      return {
        store: st,
        closed: this.storeClosedOn(st, p.dayIndex),
        count,
        min,
        full: min > 0 && count >= min,
        home: st.id === p.row.homeStoreId,
        here: p.cell.type === 'WORK' && p.cell.storeId === st.id,
      };
    });
  });

  /** Other empty days in their week (for "every empty day"). */
  protected readonly otherBlankDays = computed(() => {
    const p = this.placeCell();
    return p ? p.row.days.filter((c, i) => i !== p.dayIndex && c.type === 'UNSET').length : 0;
  });

  /** One dot per day they should work: filled when placed at work, red when over. */
  protected workDots(row: EmployeeRow): ('on' | 'off' | 'over')[] {
    const dots: ('on' | 'off' | 'over')[] = [];
    for (let i = 0; i < Math.max(row.expectedWorkDays, row.scheduledWorkDays); i++) {
      dots.push(i >= row.expectedWorkDays ? 'over' : i < row.scheduledWorkDays ? 'on' : 'off');
    }
    return dots;
  }

  protected async place(choice: number | 'OFF' | 'UNSET'): Promise<void> {
    const p = this.placeCell();
    const s = this.schedule();
    if (!p || !s) return;
    const type: DayType = choice === 'OFF' ? 'OFF' : choice === 'UNSET' ? 'UNSET' : 'WORK';
    const storeId = typeof choice === 'number' ? choice : null;
    // "Every empty day": the same store on their other empty days that it is open.
    const store = storeId == null ? null : s.stores.find((x) => x.id === storeId) ?? null;
    const targets = [p.cell.entryId];
    if (this.placeAll && store) {
      p.row.days.forEach((c, i) => {
        if (i !== p.dayIndex && c.type === 'UNSET' && !this.storeClosedOn(store, i)) targets.push(c.entryId);
      });
    }
    this.working.set(true);
    let latest: Schedule | null = null;
    try {
      for (const entryId of targets) {
        latest = await firstValueFrom(this.api.updateScheduleEntry(s.id, entryId, type, storeId));
      }
    } catch {
      // The error is shown by the HTTP handler; keep what was saved.
    }
    if (latest) this.schedule.set(latest);
    this.working.set(false);
    this.placing.set(null);
    this.loadDrafts();
  }

  /** Whether the week shown has passed, and so is locked for managers. */
  private loadPastWeek(): void {
    const areaId = this.areaId();
    const week = this.weekStart();
    // Weeks still running or ahead are never locked: no need to ask.
    if (areaId == null || !this.auth.canManage() || addDays(week, 6) >= today()) {
      this.pastWeek.set(null);
      return;
    }
    this.api.pastWeekStatus(areaId, week).subscribe({
      next: (st) => {
        if (this.areaId() === areaId && this.weekStart() === week) this.pastWeek.set(st);
      },
      error: () => this.pastWeek.set(null),
    });
  }

  /** Managers: ask an admin to open this week so it can be changed. */
  protected async askForAccess(): Promise<void> {
    const areaId = this.areaId();
    if (areaId == null) return;
    const week = this.weekStart();
    const reason = await this.confirm.askWithInput({
      title: 'Ask an admin for access?',
      message: `${this.weekLabel()} is locked.`,
      icon: 'bi-unlock',
      input: { label: 'What needs changing?', placeholder: 'e.g. Ana and Ben swapped Tuesday', required: true, maxLength: 500 },
      confirmText: 'Send request',
    });
    if (reason === null || !reason.trim()) return;
    this.askingAccess.set(true);
    this.api.askPastWeekAccess(areaId, week, reason.trim()).subscribe({
      next: () => {
        this.askingAccess.set(false);
        this.toast.success('Request sent.');
        this.loadPastWeek();
      },
      error: () => this.askingAccess.set(false),
    });
  }

  /** Admins: decide on a manager's request to open this week. */
  protected async decideAccess(approve: boolean): Promise<void> {
    const req = this.pastWeek()?.request;
    if (!req) return;
    let note: string | null = null;
    if (!approve) {
      note = await this.confirm.askWithInput({
        title: `Turn down ${req.requestedByName.split(' ')[0]}'s request?`,
        message: `The week of ${this.weekLabel()} stays locked.`,
        icon: 'bi-lock',
        tone: 'danger',
        input: { label: 'Reason (optional, shown to the manager)', placeholder: 'e.g. Payroll is already done' },
        confirmText: 'Turn down',
      });
      if (note === null) return;
    }
    this.askingAccess.set(true);
    this.api.decidePastWeekAccess(req.id, approve, note).subscribe({
      next: () => {
        this.askingAccess.set(false);
        this.toast.success(approve ? `Opened for ${req.requestedByName} for 24 hours.` : 'Request turned down.');
        this.loadPastWeek();
      },
      error: () => this.askingAccess.set(false),
    });
  }

  /** Admins: lock the week again before its time runs out. */
  protected lockAgain(): void {
    const req = this.pastWeek()?.request;
    if (!req) return;
    this.api.lockPastWeek(req.id).subscribe(() => {
      this.toast.info('Locked again.');
      this.loadPastWeek();
    });
  }

  protected accessTime(iso: string | null): string {
    if (!iso) return '';
    return new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  /** Managers: refreshes who has sent their day-off request for the week shown. */
  protected loadRequestStatus(): void {
    const areaId = this.areaId();
    if (areaId == null || !this.auth.canManage()) {
      this.requestStatus.set(null);
      return;
    }
    const week = this.weekStart();
    this.statusFetchedAt = Date.now();
    this.api.weekRequests(areaId, week).subscribe({
      next: (status) => {
        if (status.weekStart === this.weekStart()) this.requestStatus.set(status);
      },
      error: () => this.requestStatus.set(null),
    });
  }

  /** Suggests a day off for everyone who hasn't asked (or was turned down); the manager can change each day. */
  protected openSuggestions(): void {
    const areaId = this.areaId();
    if (areaId == null) return;
    this.suggesting.set(true);
    this.api.suggestDaysOff(areaId, this.weekStart()).subscribe({
      next: (list) => {
        this.suggesting.set(false);
        if (list.length === 0) {
          this.toast.info('Everyone already has a day off this week.');
          return;
        }
        this.suggestions.set(list.map((x) => ({ ...x, pick: x.date, include: true })));
        this.suggestOpen.set(true);
      },
      error: () => this.suggesting.set(false),
    });
  }

  protected setSuggestion(i: number, change: Partial<{ pick: string; include: boolean }>): void {
    this.suggestions.update((list) => list.map((x, k) => (k === i ? { ...x, ...change } : x)));
  }

  protected readonly chosenSuggestions = computed(() => this.suggestions().filter((x) => x.include));

  protected applySuggestions(): void {
    const areaId = this.areaId();
    const items = this.chosenSuggestions().map((x) => ({ employeeId: x.employeeId, date: x.pick }));
    if (areaId == null || items.length === 0) return;
    this.suggesting.set(true);
    this.api.assignDaysOff(areaId, items).subscribe({
      next: (done) => {
        this.suggesting.set(false);
        this.suggestOpen.set(false);
        this.toast.success(`${done.length} day${done.length === 1 ? '' : 's'} off given.`);
        this.load();
      },
      error: () => this.suggesting.set(false),
    });
  }

  /** "Tue" or "Tue, Sat" for a list of dates. */
  /** The "who picked what" groups for the glance board, in a fixed order, people A to Z; empty groups left out. */
  protected glanceSections(rs: WeekRequestStatus): {
    key: string; title: string; note: string; icon: string; tone: string; people: WeekRequestPerson[];
  }[] {
    const all = [
      { key: 'requested', title: 'Requested', note: 'Asked for their days off', icon: 'bi-check2-circle', tone: 'green',
        people: rs.others.filter((p) => (p.askedDates ?? p.dates).length > 0).map((p) => ({ ...p, dates: p.askedDates ?? p.dates })) },
      { key: 'given', title: 'Given by manager', note: 'A manager gave the day off', icon: 'bi-person-check', tone: 'blue',
        people: rs.others.filter((p) => (p.askedDates ?? p.dates).length === 0) },
      { key: 'regular', title: 'Regular day off', note: 'Their usual day each week', icon: 'bi-arrow-repeat', tone: 'purple', people: rs.regular ?? [] },
      { key: 'fewer', title: 'Fewer days than usual', note: 'Asked for less than they normally take', icon: 'bi-dash-circle', tone: 'blue', people: rs.fewer },
      { key: 'missing', title: 'No request yet', note: 'The system picks for them at generate', icon: 'bi-hourglass-split', tone: 'red', people: rs.missing },
      { key: 'reserved', title: 'Off assigned by system', note: "Didn't ask: the system gave a day", icon: 'bi-cpu', tone: 'teal', people: rs.reserved },
      { key: 'denied', title: 'Turned down', note: 'Their request was not given', icon: 'bi-x-octagon', tone: 'amber', people: rs.denied },
      { key: 'fullWeek', title: 'Working all 7 days', note: 'No day off this week', icon: 'bi-calendar-week', tone: 'slate', people: rs.fullWeek },
    ];
    return all.filter((g) => g.people.length > 0).map((g) => ({ ...g, people: this.az(g.people) }));
  }

  /** "Mon 16" for a date. */
  protected shortDay(date: string): string {
    const d = new Date(date + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + d.getDate();
  }

  protected dayLabels(dates: string[]): string {
    return dates.map((d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' })).join(', ');
  }

  /** Throws the week's schedule away so it can be generated again from scratch. */
  protected async reset(): Promise<void> {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const ok = await this.confirm.ask({
      title: 'Delete this schedule?',
      message: `${s.areaName} · ${this.weekLabel()}`,
      icon: 'bi-trash3',
      tone: 'danger',
      notes: [
        'Hand changes are lost · days off stay.',
        ...(s.status === 'PUBLISHED' ? ['Staff stop seeing it until you publish again.'] : []),
        'Other tabs aren\'t touched.',
      ],
      confirmText: 'Delete',
    });
    if (!ok) {
      return;
    }
    this.working.set(true);
    this.api.resetSchedule(s.id).subscribe({
      next: () => {
        this.working.set(false);
        this.toast.success('Schedule deleted.');
        this.load();
      },
      error: () => this.working.set(false),
    });
  }

  /**
   * Deletes this week's schedule and builds it again straight away, in one step: hand edits, swaps and store moves
   * are dropped; days off (taken, regular, reserved, emergencies approved) are kept and applied again.
   */
  protected async deleteAndRegenerate(): Promise<void> {
    const s = this.schedule();
    const areaId = this.areaId();
    if (!s || areaId == null) {
      return;
    }
    const ok = await this.confirm.ask({
      title: 'Reset this week?',
      message: `Back to the system's version · ${this.weekLabel()}`,
      icon: 'bi-arrow-counterclockwise',
      tone: 'danger',
      notes: [
        'Days off you gave or took back by hand are undone.',
        ...(s.status === 'PUBLISHED' ? ['Staff stop seeing it until you publish again.'] : []),
        'Other tabs aren\'t touched.',
      ],
      confirmText: 'Reset',
    });
    if (!ok) {
      return;
    }
    const week = this.weekStart();
    this.working.set(true);
    this.api.resetSchedule(s.id).subscribe({
      next: () => this.run(this.api.generateSchedule(areaId, week, true), 'Reset to the system\'s version.'),
      error: () => this.working.set(false),
    });
  }

  /** The "Working" row: people working each day against what the open stores need. */
  protected readonly dayCounts = computed(() => {
    const s = this.schedule();
    return s ? workingVsNeeded(s) : [];
  });

  /** Spare shifts this week (team can work − stores need); negative means not enough people. */
  protected readonly weekSpare = computed(() => {
    const c = this.requestStatus()?.capacity;
    return c ? c.shiftsAvailable - c.shiftsNeeded : 0;
  });

  /** Builds the week (only offered while it has no schedule; Regenerate rebuilds an existing one). */
  protected generate(): void {
    const areaId = this.areaId();
    if (areaId == null) {
      return;
    }
    this.run(this.api.generateSchedule(areaId, this.weekStart()), 'Schedule generated.');
  }

  /** Re-runs automatic store assignment and reports how the gaps changed. */
  protected autoFill(): void {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const before = s.coverageGaps.length;
    this.working.set(true);
    this.api.autoAssignStores(s.id).subscribe({
      next: (updated) => {
        this.schedule.set(updated);
        this.working.set(false);
        const after = updated.coverageGaps.length;
        if (after === 0) {
          this.toast.success('Every store covered.');
        } else if (after < before) {
          this.toast.info(`Filled ${before - after}. ${after} still short.`);
        } else {
          this.toast.info(`${after} still short · not enough people.`);
        }
      },
      error: () => this.working.set(false),
    });
  }

  protected async publish(): Promise<void> {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const notes: string[] = [];
    if (s.pendingDayOffRequests > 0) {
      notes.push(`${s.pendingDayOffRequests} day-off request(s) are still pending; those people are scheduled to work.`);
    }
    if (this.noDayOff().length > 0) {
      notes.push(`${this.noDayOff().length} people have no day off this week: ${this.noDayOffNames()}.`);
    }
    if (s.coverageGaps.length > 0) {
      notes.push(`${s.coverageGaps.length} store-day(s) below minimum.`);
    }
    const ok = await this.confirm.ask({
      title: 'Publish schedule?',
      message: `All ${s.rows.length} staff see ${this.weekLabel()} and get a message.`,
      icon: 'bi-send-check',
      tone: notes.length ? 'warning' : 'primary',
      notes,
      confirmText: notes.length ? 'Publish anyway' : 'Publish',
    });
    if (!ok) {
      return;
    }
    this.run(this.api.publishSchedule(s.id), 'Schedule published.');
  }

  protected async revert(): Promise<void> {
    const s = this.schedule();
    if (
      s &&
      (await this.confirm.ask({
        title: 'Edit the published schedule?',
        message: 'It goes back to draft. Staff can\'t see this week until you publish again.',
        icon: 'bi-exclamation-triangle',
        tone: 'danger',
        notes: ['Every change you make is highlighted for everyone.'],
        confirmText: 'Edit schedule',
        cancelText: 'Keep it published',
      }))
    ) {
      this.run(this.api.revertSchedule(s.id), 'Back to draft · publish again when you\'re done.');
    }
  }

  // ---------- Save draft, then add people where needed ----------

  /** The "Add people where needed" panel. */
  protected readonly fillOpen = signal(false);

  /** "Save draft": everything up to here is kept, so the manager can stop and carry on later. */
  protected saveDraft(): void {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const gaps = s.coverageGaps.length;
    this.run(
      this.api.saveDraft(s.id),
      gaps > 0
        ? `Draft saved. ${gaps} store-day${gaps === 1 ? ' needs' : 's need'} people — use "Add people where needed".`
        : 'Draft saved. Every store is covered.',
    );
  }

  /**
   * Every short store-day, with the people who could be added there: only people who work that day (never anyone who
   * is off), coming from no store or from a store that has more than its minimum, so the move doesn't open a new gap.
   */
  protected readonly fillGaps = computed<FillGap[]>(() => {
    const s = this.schedule();
    if (!s) {
      return [];
    }
    return s.coverageGaps.map((gap) => {
      const dayIndex = s.dates.indexOf(gap.date);
      const countAt = (storeId: number) =>
        s.storeCoverage.find((c) => c.storeId === storeId)?.dailyHeadCount[dayIndex] ?? 0;
      const minAt = (storeId: number) => {
        const c = s.storeCoverage.find((x) => x.storeId === storeId);
        return c ? minOn(c, dayIndex) : 0;
      };
      const candidates: FillCandidate[] = s.rows
        .map((row) => ({ row, cell: row.days[dayIndex] }))
        .filter(({ cell }) => cell.type === 'WORK' && cell.storeId !== gap.storeId)
        // Only people allowed at this store (their home store, or one of the stores they float to).
        .filter(({ row }) => !row.floatStoreIds?.length || row.homeStoreId === gap.storeId || row.floatStoreIds.includes(gap.storeId))
        .filter(({ cell }) => cell.storeId === null || countAt(cell.storeId) > minAt(cell.storeId))
        .map(({ row, cell }) => ({
          row,
          cell,
          from:
            cell.storeId === null
              ? 'No store yet'
              : `${cell.storeName} (${countAt(cell.storeId)} there, ${minAt(cell.storeId)} needed)`,
          pendingRequest: !!cell.request,
        }))
        .sort(
          (a, b) =>
            Number(a.pendingRequest) - Number(b.pendingRequest) ||
            Number(a.cell.storeId !== null) - Number(b.cell.storeId !== null) ||
            Number(b.row.homeStoreId === gap.storeId) - Number(a.row.homeStoreId === gap.storeId) ||
            Number(a.row.storeRole === 'PRIMARY') - Number(b.row.storeRole === 'PRIMARY') ||
            a.row.employeeName.localeCompare(b.row.employeeName),
        );
      return { gap, dayIndex, missing: gap.required - gap.scheduled, candidates };
    });
  });

  // ---------- People who haven't picked ----------

  /** No regular day off and no request this week (the system would pick for them): managers call or message them. */
  protected readonly notPicked = computed(() => {
    const rs = this.requestStatus();
    return rs ? [...rs.missing, ...rs.reserved].sort((a, b) => a.name.localeCompare(b.name)) : [];
  });
  protected readonly notPickedOpen = signal(false);
  protected readonly shownNotPicked = computed(() =>
    this.notPickedOpen() ? this.notPicked() : this.notPicked().slice(0, 5),
  );
  protected readonly formatPhone = formatPhone;

  /** The message box: who it's for and what it says. */
  protected readonly messageTo = signal<WeekRequestPerson | null>(null);
  protected messageText = '';
  protected readonly messageSending = signal(false);
  protected messageError(): string {
    return RULES.safeText.re.test(this.messageText) ? '' : RULES.safeText.msg;
  }

  protected openMessage(p: WeekRequestPerson): void {
    const first = p.name.split(' ')[0];
    this.messageText =
      `Hi ${first}, please pick your day off for the week of ${this.weekLabel()} in the AllianceTel app. ` +
      `If you don't, the system will pick one for you.`;
    this.messageTo.set(p);
  }

  protected sendMessage(): void {
    const p = this.messageTo();
    if (!p || this.messageSending()) {
      return;
    }
    this.messageSending.set(true);
    this.api.messagePerson(p.employeeId, this.messageText.trim()).subscribe({
      next: (r) => {
        this.messageSending.set(false);
        this.messageTo.set(null);
        const first = p.name.split(' ')[0];
        this.toast.success(`Message sent to ${first} by ${r.sentBy.join(', ')}.`);
        if (r.notSentBy.length) {
          this.toast.info(`Not sent by: ${r.notSentBy.join('; ')}.`);
        }
      },
      error: () => this.messageSending.set(false),
    });
  }

  /** One message to everyone who hasn't picked, instead of one at a time. */
  protected readonly messageAllOpen = signal(false);
  protected messageAllText = '';
  protected readonly notPickedNames = computed(() => this.notPicked().map((p) => p.name).join(', '));
  protected messageAllError(): string {
    return RULES.safeText.re.test(this.messageAllText) ? '' : RULES.safeText.msg;
  }

  protected openMessageAll(): void {
    this.messageAllText =
      `Hi {first}, please pick your day off for the week of ${this.weekLabel()} in the AllianceTel app. ` +
      `If you don't, the system will pick one for you.`;
    this.messageAllOpen.set(true);
  }

  protected sendMessageAll(): void {
    const people = this.notPicked();
    if (!people.length || this.messageSending()) {
      return;
    }
    this.messageSending.set(true);
    this.api.messageMany(people.map((p) => p.employeeId), this.messageAllText.trim()).subscribe({
      next: (r) => {
        this.messageSending.set(false);
        this.messageAllOpen.set(false);
        if (r.sent.length) {
          this.toast.success(`Message sent to ${r.sent.length} ${r.sent.length === 1 ? 'person' : 'people'}.`);
        }
        if (r.notReached.length) {
          const names = r.notReached.map((n) => n.name.split(' ')[0]).join(', ');
          this.toast.error(`Couldn't reach ${r.notReached.length}: ${names}. Call them instead.`);
        }
      },
      error: () => this.messageSending.set(false),
    });
  }

  /** The short-staffed card shows a few store-days until opened up, so a bad week doesn't push the schedule down. */
  protected readonly gapPreview = 4;
  protected readonly gapsExpanded = signal(false);
  protected readonly shownGaps = computed(() =>
    this.gapsExpanded() ? this.fillGaps() : this.fillGaps().slice(0, this.gapPreview),
  );

  protected openFill(): void {
    this.fillOpen.set(true);
  }

  /** Adds one person to a short store for that day. */
  protected async addPerson(g: FillGap, c: FillCandidate): Promise<void> {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const day = formatDay(g.gap.date, { weekday: 'long', month: 'short', day: 'numeric' });
    if (!(await this.confirmPrimaryMove(c.row, g.gap.storeId, 'on ' + day, g.dayIndex))) {
      return;
    }
    const first = c.row.employeeName.split(' ')[0];
    this.working.set(true);
    this.api.addToStore(s.id, c.cell.entryId, g.gap.storeId).subscribe({
      next: (updated) => {
        this.schedule.set(updated);
        this.working.set(false);
        this.toast.success(`${first} added to ${g.gap.storeName} on ${day}.`);
        if (updated.coverageGaps.length === 0) {
          this.fillOpen.set(false);
          this.toast.success('Every store covered.');
        }
      },
      error: () => this.working.set(false),
    });
  }

  // ---------- PDF ----------

  protected readonly pdfBusy = signal<'download' | 'share' | 'merge' | null>(null);

  protected async downloadPdf(): Promise<void> {
    const s = this.schedule();
    if (!s || this.pdfBusy()) {
      return;
    }
    this.pdfBusy.set('download');
    try {
      await downloadBlob(await buildSchedulePdf(withGuests(s)), schedulePdfName(s));
    } catch {
      this.toast.error("Couldn't create the PDF. Please try again.");
    } finally {
      this.pdfBusy.set(null);
    }
  }

  // ---------- Several areas in one PDF (Market Managers and admins) ----------

  /** Market Managers (and admins) with more than one area: the week's schedules of the areas they pick, in one PDF. */
  protected readonly canMergePdf = computed(() => this.auth.isAreaAdmin() && this.areas().length > 1);
  protected readonly mergeOpen = signal(false);
  /** The areas ticked for the merged PDF. */
  protected readonly mergePick = signal<ReadonlySet<number>>(new Set());

  protected openMerge(): void {
    this.mergePick.set(new Set(this.areas().map((a) => a.id)));
    this.mergeOpen.set(true);
  }

  protected toggleMerge(id: number): void {
    const next = new Set(this.mergePick());
    if (!next.delete(id)) next.add(id);
    this.mergePick.set(next);
  }

  protected setMergeAll(on: boolean): void {
    this.mergePick.set(new Set(on ? this.areas().map((a) => a.id) : []));
  }

  /**
   * One PDF with every picked area's week, area after area. The area open on the page goes in as it is shown (the
   * tab in view); the others with their main schedule. Areas with no schedule that week are left out, and named.
   */
  protected async downloadMerged(): Promise<void> {
    const picked = this.areas().filter((a) => this.mergePick().has(a.id));
    if (picked.length === 0 || this.pdfBusy()) return;
    const week = this.weekStart();
    const shown = this.schedule();
    this.pdfBusy.set('merge');
    try {
      const found = await Promise.all(picked.map((a) =>
        shown && shown.areaId === a.id && shown.weekStart === week
          ? Promise.resolve<Schedule | null>(shown)
          : firstValueFrom(this.api.schedule(a.id, week)).catch(() => null)));
      const list = found.filter((s): s is Schedule => !!s).map((s) => withGuests(s));
      if (list.length === 0) {
        this.toast.error('No schedule made yet for this week.');
        return;
      }
      await downloadBlob(await buildSchedulesPdf(list), mergedPdfName(list));
      this.mergeOpen.set(false);
      const missing = picked.filter((_, i) => !found[i]).map((a) => a.name);
      if (missing.length) this.toast.info(`No schedule yet, left out: ${missing.join(', ')}`);
    } catch {
      this.toast.error("Couldn't create the PDF. Please try again.");
    } finally {
      this.pdfBusy.set(null);
    }
  }

  /** The week's days for the "Day image" menu: "Mon" and "Nov 30". */
  protected readonly imageDays = computed(() =>
    (this.schedule()?.dates ?? []).map((d) => ({
      weekday: formatDay(d, { weekday: 'short' }),
      date: formatDay(d, { month: 'short', day: 'numeric' }),
    })),
  );
  protected readonly imageBusy = signal(false);

  /**
   * Downloads one day of the tab on screen as a picture (team on the left, stores on the right), ready to post in
   * the group. Works on every tab, draft or published, so one day can go out before the whole week does.
   */
  protected readonly imageOpen = signal(false);
  protected readonly imageDay = signal(0);
  /** The picture of the day picked, to look at before sharing it. */
  protected readonly imageUrl = signal<string | null>(null);
  private imageBlob: Blob | null = null;

  /** Opens the day picture on today (or the first day still to come). */
  protected openDayImage(): void {
    const s = this.schedule();
    if (!s) return;
    const i = s.dates.findIndex((d) => d >= today());
    this.imageOpen.set(true);
    void this.showDayImage(i < 0 ? 0 : i);
  }

  protected closeDayImage(): void {
    this.imageOpen.set(false);
    this.clearDayImage();
  }

  private clearDayImage(): void {
    const url = this.imageUrl();
    if (url) URL.revokeObjectURL(url);
    this.imageUrl.set(null);
    this.imageBlob = null;
  }

  /** Builds the picture of that day and shows it. */
  protected async showDayImage(dayIndex: number): Promise<void> {
    const s = this.schedule();
    if (!s) return;
    this.imageDay.set(dayIndex);
    this.clearDayImage();
    this.imageBusy.set(true);
    try {
      const blob = await buildDayImage(withGuests(s, dayIndex), dayIndex);
      // Another day was tapped meanwhile: that one wins.
      if (this.imageDay() !== dayIndex || !this.imageOpen()) return;
      this.imageBlob = blob;
      this.imageUrl.set(URL.createObjectURL(blob));
    } catch {
      this.toast.error("Couldn't create the image. Please try again.");
    } finally {
      this.imageBusy.set(false);
    }
  }

  protected async downloadDayImage(): Promise<void> {
    const s = this.schedule();
    if (!s || !this.imageBlob) return;
    await downloadBlob(this.imageBlob, dayImageName(s, this.imageDay()));
  }

  /** Opens the share sheet with the picture (WhatsApp, Messages…); where that isn't possible, downloads it. */
  protected async shareDayImage(): Promise<void> {
    const s = this.schedule();
    if (!s || !this.imageBlob) return;
    const name = dayImageName(s, this.imageDay());
    const day = formatDay(s.dates[this.imageDay()], { weekday: 'long', month: 'short', day: 'numeric' });
    try {
      const result = await shareFile(this.imageBlob, name, `${s.areaName} · ${day}`);
      if (result === 'unsupported') {
        await downloadBlob(this.imageBlob, name);
        this.toast.info("This browser can't share files directly, so the image was downloaded.");
      }
    } catch {
      this.toast.error("Couldn't share the image. Try Download instead.");
    }
  }

  /** Opens the share sheet with the PDF (WhatsApp, Mail…). Where sharing files isn't possible, downloads it instead. */
  protected async sharePdf(): Promise<void> {
    const s = this.schedule();
    if (!s || this.pdfBusy()) {
      return;
    }
    this.pdfBusy.set('share');
    try {
      const blob = await buildSchedulePdf(withGuests(s));
      const name = schedulePdfName(s);
      const result = await sharePdf(blob, name, `${s.areaName} schedule · ${this.weekLabel()}`);
      if (result === 'unsupported') {
        await downloadBlob(blob, name);
        this.toast.info("This browser can't share files directly, so the PDF was downloaded. Attach it to your message.");
      }
    } catch {
      this.toast.error("Couldn't share the PDF. Try Download PDF instead.");
    } finally {
      this.pdfBusy.set(null);
    }
  }

  /** People A to Z by name. */
  protected az<T extends { name: string }>(list: T[] | null | undefined): T[] {
    return [...(list ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  /** A store's minimum on that day of the week (its own for the day, e.g. fewer on Sunday, or the usual one). */
  protected minOn = minOn;

  /** True when a store has fewer people than its minimum on that day of the week. */
  protected isShort(storeId: number | null, minStaffPerDay: number, scheduled: number): boolean {
    return storeId !== null && scheduled < minStaffPerDay;
  }

  /** Whether any store is short-staffed on the given date (for the red dot in the day header). */
  protected dayHasGap(date: string): boolean {
    return (this.schedule()?.coverageGaps ?? []).some((g) => g.date === date);
  }

  /** "1/2" head count for a store on the day being edited, shown in the store pickers. */
  protected storeCount(storeId: number, dayIndex: number): string {
    const c = this.schedule()?.storeCoverage.find((x) => x.storeId === storeId);
    if (!c) {
      return '';
    }
    const n = c.dailyHeadCount[dayIndex];
    const min = minOn(c, dayIndex);
    return min > 0 ? `${n}/${min}${n < min ? ' · short' : ''}` : `${n}`;
  }

  /** "Oceanside Mission Ave" → "OMA": a short store code when none is set. */
  protected initialsOf(name: string): string {
    return name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 4).toUpperCase();
  }

  /** "Maria Garcia" → "MG". */
  protected initials(name: string): string {
    const parts = name.trim().split(/\s+/);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  /** Hover text for a person: code, role at their store and what that means. */
  protected personTitle(row: EmployeeRow): string {
    if (row.storeless) {
      return `${row.employeeName} (${row.employeeCode}) · Operations: Work or Off, no store`;
    }
    const where = row.homeStoreName ? ` at ${row.homeStoreName}` : '';
    return `${row.employeeName} (${row.employeeCode}) · ${this.storeRoleLabels[row.storeRole]}${where}: ${this.storeRoleHelp[row.storeRole]}`;
  }

  /** A store's color, for the home-store chip. */
  protected storeColor(storeId: number | null): string | null {
    return storeId == null ? null : (this.schedule()?.stores.find((x) => x.id === storeId)?.color ?? null);
  }

  /** "10am–8pm", or "Closed". */
  /** "Mon 16" for a yyyy-mm-dd date. */
  protected dayLabel(date: string): string {
    const d = new Date(date + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + d.getDate();
  }

  protected hoursLabel(h: DayHours): string {
    return formatHours(h);
  }

  /** The shift for a work day, which follows the store's hours that day. */
  protected shiftHours(cell: DayCell): string {
    return cell.opensAt && cell.closesAt ? `${formatTime(cell.opensAt)}–${formatTime(cell.closesAt)}` : '';
  }

  /** The store's hours on the given day of this week (index 0 = Monday). */
  private storeHoursOn(store: StoreRef, dayIndex: number): DayHours | undefined {
    const day = this.schedule()?.dates[dayIndex];
    if (!day) {
      return undefined;
    }
    const weekday = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][
      new Date(day + 'T00:00:00').getDay()
    ];
    return store.hours?.find((h) => h.day === weekday);
  }

  protected storeClosedOn(store: StoreRef, dayIndex: number): boolean {
    return !!this.storeHoursOn(store, dayIndex)?.closed;
  }

  /** Shown next to each store in the pickers, e.g. "10am–8pm · 1/2 · short that day". */
  protected storeOptionNote(store: StoreRef, dayIndex: number): string {
    const h = this.storeHoursOn(store, dayIndex);
    if (h?.closed) {
      return 'closed that day';
    }
    return `${h ? formatHours(h) + ' · ' : ''}${this.storeCount(store.id, dayIndex)} that day`;
  }

  /** Greys out cells at other stores when a store filter is on. */
  protected dimmed(cell: DayCell): boolean {
    const store = this.storeFilter();
    return store != null && (cell.type !== 'WORK' || cell.storeId !== store);
  }

  protected chipLabel(cell: DayCell): string {
    return cell.type === 'WORK' ? (cell.storeName ?? 'No store') : this.dayTypeLabels[cell.type];
  }

  /** Managers and admins can click an approved day off (draft or published) to revoke it. */
  protected canRevoke(cell: DayCell): boolean {
    return this.canChange() && cell.type === 'REQUESTED_OFF' && !!cell.approvedRequestId;
  }

  protected openCell(row: EmployeeRow, dayIndex: number): void {
    const cell = row.days[dayIndex];
    if (this.auth.isAreaManager()) {
      // View only: a tap proposes a change for their draft.
      if (this.canPropose()) this.openPropose(row, dayIndex);
      return;
    }
    if (row.storeless) {
      // Operations: no store of their own, just Work or Off, the stores they go to and their task list.
      if (this.canEdit() || this.canVisit(row, cell)) {
        this.opsType = cell.type === 'WORK' ? 'WORK' : 'OFF';
        this.opsDay.set({ employeeId: row.employeeId, dayIndex });
      } else if (cell.type === 'REQUESTED_OFF' && this.canRevoke(cell)) {
        void this.revokeDayOff(row, cell);
      }
      return;
    }
    if (this.isHandDraft()) {
      // Drafts: a simple picker (a store, Off, or Empty). Every day is the manager's, an approved day off too.
      if (this.canEdit()) {
        this.placeAll = false;
        this.placing.set({ row, dayIndex });
      }
      return;
    }
    if (!this.canEdit()) {
      // A published week: an approved day off can still be revoked here (they're told why).
      if (cell.type === 'REQUESTED_OFF' && this.canRevoke(cell)) void this.revokeDayOff(row, cell);
      return;
    }
    // Any day can be changed, an approved day off too (working it takes it back; they're told).
    this.editType = cell.type === 'REQUESTED_OFF' ? 'OFF' : cell.type;
    this.editStoreId = cell.storeId ?? this.openHomeStore(row, dayIndex);
    this.weekStoreId = cell.storeId ?? row.homeStoreId;
    this.swapWith.set(null);
    this.editing.set({ row, dayIndex });
  }

  protected closeEditor(): void {
    this.editing.set(null);
  }

  /**
   * Revoking a day off happens here, on the schedule (the Day-off Requests page no longer does it): the person
   * goes back to work that day and is told why.
   */
  protected async revokeDayOff(row: EmployeeRow, cell: DayCell): Promise<void> {
    const id = cell.approvedRequestId;
    if (!id) return;
    const first = row.employeeName.split(' ')[0];
    const day = formatDay(cell.date, { weekday: 'long', month: 'short', day: 'numeric' });
    const reason = await this.confirm.askWithInput({
      title: `Revoke ${first}'s day off?`,
      message: `${first} works ${day} instead. They're told why.`,
      icon: 'bi-calendar-x',
      tone: 'danger',
      input: { label: 'Reason (required, shown to the employee)', placeholder: 'e.g. Store event that day', required: true },
      confirmText: 'Revoke day off',
    });
    if (reason === null || !reason.trim()) {
      if (reason !== null) this.toast.error('Give a reason for revoking the day off.');
      return;
    }
    this.working.set(true);
    this.api.changeDayOffDecision(id, 'REJECTED', reason.trim()).subscribe({
      next: () => {
        this.working.set(false);
        this.toast.success(`${first} works on ${day} again.`);
        this.load();
      },
      error: () => this.working.set(false),
    });
  }

  /** The person's home store if it is open on that day; otherwise a store has to be picked. */
  private openHomeStore(row: EmployeeRow, dayIndex: number): number | null {
    const home = this.schedule()?.stores.find((st) => st.id === row.homeStoreId);
    return home && !this.storeClosedOn(home, dayIndex) ? home.id : null;
  }

  /** A work day must have a store whenever the area has stores. */
  protected storeMissing(): boolean {
    return this.editType === 'WORK' && this.editStoreId === null && (this.schedule()?.stores.length ?? 0) > 0;
  }

  protected async saveDay(): Promise<void> {
    if (this.storeMissing()) {
      return;
    }
    const s = this.schedule();
    const e = this.editCell();
    if (!s || !e) {
      return;
    }
    const storeId = this.editType === 'WORK' ? this.editStoreId : null;
    if (this.editType === e.cell.type && storeId === e.cell.storeId) {
      this.closeEditor();
      return;
    }
    const when = 'on ' + formatDay(e.cell.date, { weekday: 'long', month: 'short', day: 'numeric' });
    if (!(await this.confirmPrimaryMove(e.row, storeId, when, e.dayIndex))) {
      return;
    }
    this.run(this.api.updateScheduleEntry(s.id, e.cell.entryId, this.editType, storeId), 'Day updated.', true);
  }

  protected async swap(): Promise<void> {
    const s = this.schedule();
    const e = this.editCell();
    const other = this.swapCandidates().find((c) => c.cell.entryId === this.swapWith());
    if (!s || !e || !other) {
      return;
    }
    // After a swap each person takes the other's store; warn if that pulls a primary away from home.
    const when = 'on ' + formatDay(e.cell.date, { weekday: 'long', month: 'short', day: 'numeric' });
    const newStoreForMe = other.cell.type === 'WORK' ? other.cell.storeId : null;
    const newStoreForOther = e.cell.type === 'WORK' ? e.cell.storeId : null;
    if (
      !(await this.confirmPrimaryMove(e.row, newStoreForMe, when, e.dayIndex)) ||
      !(await this.confirmPrimaryMove(other.row, newStoreForOther, when, e.dayIndex))
    ) {
      return;
    }
    this.run(
      this.api.swapEntries(s.id, e.cell.entryId, other.cell.entryId),
      `Swapped ${e.row.employeeName} and ${other.row.employeeName} on ${formatDay(e.cell.date, { weekday: 'long' })}.`,
      true,
    );
  }

  protected async moveWeek(): Promise<void> {
    const s = this.schedule();
    const e = this.editCell();
    if (!s || !e || this.weekStoreId == null) {
      return;
    }
    if (!(await this.confirmPrimaryMove(e.row, this.weekStoreId, 'for the whole week', null))) {
      return;
    }
    const store = s.stores.find((x) => x.id === this.weekStoreId);
    this.run(
      this.api.moveForWeek(s.id, e.row.employeeId, this.weekStoreId),
      `${e.row.employeeName} works at ${store?.name ?? 'the selected store'} all week.`,
      true,
    );
  }

  // ---------- Drag and drop ----------
  // Drop a day on a colleague's box in the same column to swap, or on a store's row to move the person there.
  // Clicking a day still opens the editor (and is the way to edit on touch screens).

  protected readonly drag = signal<{ row: EmployeeRow; dayIndex: number } | null>(null);
  protected readonly dropKey = signal<string | null>(null);

  protected canDrag(cell: DayCell): boolean {
    // Any day can be dragged, an approved day off too: every tab is the manager's to change.
    return this.canEdit() && !this.working() && cell.type !== 'UNSET';
  }

  protected isDragSource(row: EmployeeRow, dayIndex: number): boolean {
    const d = this.drag();
    return d !== null && d.row.employeeId === row.employeeId && d.dayIndex === dayIndex;
  }

  /** Any day box can be dropped on any other one (any person, any day) unless nothing would change. */
  protected canDropOnPerson(row: EmployeeRow, dayIndex: number): boolean {
    const d = this.drag();
    if (!d || (d.row.employeeId === row.employeeId && d.dayIndex === dayIndex)) {
      return false;
    }
    const from = d.row.days[d.dayIndex];
    const to = row.days[dayIndex];
    if (from.type === 'UNSET' && to.type === 'UNSET') {
      return false;
    }
    // Swaps across days only within one person's week (between two people, the same day).
    if (d.row.employeeId !== row.employeeId && d.dayIndex !== dayIndex) {
      return false;
    }
    return !(from.type === to.type && from.storeId === to.storeId);
  }

  /** A work day can be dropped on any open day of any store's row: the shift moves to that day and store. */
  protected canDropOnStore(storeId: number | null, dayIndex: number): boolean {
    const d = this.drag();
    if (!d || storeId === null) {
      return false;
    }
    const from = d.row.days[d.dayIndex];
    const target = d.row.days[dayIndex];
    const coverage = this.schedule()?.storeCoverage.find((c) => c.storeId === storeId);
    if (from.type !== 'WORK' || coverage?.dailyHours[dayIndex]?.closed) {
      return false;
    }
    if (dayIndex === d.dayIndex) {
      return from.storeId !== storeId;
    }
    return target.type !== 'UNSET' || this.isHandDraft();
  }

  protected onDragStart(event: DragEvent, row: EmployeeRow, dayIndex: number): void {
    if (!this.canDrag(row.days[dayIndex])) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData('text/plain', `${row.employeeId}:${dayIndex}`);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
    this.drag.set({ row, dayIndex });
  }

  protected onDragEnd(): void {
    this.drag.set(null);
    this.dropKey.set(null);
  }

  protected onDragOver(event: DragEvent, key: string, allowed: boolean): void {
    if (!allowed) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    if (this.dropKey() !== key) {
      this.dropKey.set(key);
    }
  }

  protected onDragLeave(key: string, event?: DragEvent): void {
    // Moving over a name or a label inside the same box isn't leaving it: the highlight stays steady.
    const box = event?.currentTarget;
    const to = event?.relatedTarget;
    if (box instanceof Node && to instanceof Node && box.contains(to)) {
      return;
    }
    if (this.dropKey() === key) {
      this.dropKey.set(null);
    }
  }

  // ---------- The page follows a drag ----------
  // While a name is dragged (with the mouse or a finger) and the pointer is near the top or bottom of the screen, the
  // page keeps scrolling by itself, faster the closer the pointer is to the edge, whether the pointer moves or not.
  // Near the sides of the week table, the table scrolls sideways. So a name picked up at the top (the Team list)
  // reaches a store far down the page in one drag.

  private autoScroll: {
    x: number;
    y: number;
    timer: ReturnType<typeof setInterval>;
    /** The pointer has been clear of that edge since the drag began (a drag that starts at an edge doesn't scroll at once). */
    armedUp: boolean;
    armedDown: boolean;
    /** When the last step ran: the speed is per second, however often the browser lets the steps run during a drag. */
    last: number;
  } | null = null;

  private startAutoScroll(x: number, y: number): void {
    this.stopAutoScroll();
    this.autoScroll = {
      x, y, armedUp: false, armedDown: false, last: performance.now(),
      timer: setInterval(() => this.autoScrollStep(), 16),
    };
  }

  private stopAutoScroll(): void {
    if (this.autoScroll) clearInterval(this.autoScroll.timer);
    this.autoScroll = null;
  }

  private autoScrollStep(): void {
    const a = this.autoScroll;
    if (!a) return;
    if (!this.drag() && !this.teamDrag()) {
      this.stopAutoScroll();
      return;
    }
    const now = performance.now();
    const dt = Math.min(0.25, (now - a.last) / 1000);
    a.last = now;
    const h = window.innerHeight;
    // The bar at the top of the app covers the first part of the screen: the top zone starts below it.
    const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    const zone = Math.min(150, h * 0.22);
    const topEdge = Math.max(0, bar) + zone;
    const bottomEdge = h - zone;
    // From 350 px a second at the start of the zone up to 2,200 at the very edge.
    const speed = (depth: number) => (350 + 1850 * Math.min(1, Math.max(0, depth / zone))) * dt;
    const inTop = a.y < topEdge;
    const inBottom = a.y > bottomEdge;
    if (!inTop) a.armedUp = true;
    if (!inBottom) a.armedDown = true;
    if (inTop && a.armedUp) window.scrollBy(0, -speed(topEdge - a.y));
    else if (inBottom && a.armedDown) window.scrollBy(0, speed(a.y - bottomEdge));

    const table = document.querySelector<HTMLElement>('.store-board, .schedule-grid')?.closest<HTMLElement>('.table-responsive');
    if (table) {
      const r = table.getBoundingClientRect();
      if (a.y > r.top && a.y < r.bottom) {
        // The first column stays in place, so the left edge starts after it.
        const first = table.querySelector('th:first-child')?.getBoundingClientRect().width ?? 0;
        const side = Math.min(70, r.width * 0.12);
        if (a.x < r.left + first + side) table.scrollLeft -= 700 * dt;
        else if (a.x > r.right - side) table.scrollLeft += 700 * dt;
      }
    }
    // The box under a finger changes as the page moves.
    if (this.touchDrag?.active) this.dropKey.set(this.touchTarget()?.key ?? null);
  }

  /** The mouse while it drags a name: where it is, for the scrolling above (starts with the first move). */
  @HostListener('document:dragover', ['$event'])
  protected onDragNearEdge(event: DragEvent): void {
    if (!this.drag() && !this.teamDrag()) {
      return;
    }
    if (!this.autoScroll) {
      this.startAutoScroll(event.clientX, event.clientY);
    } else {
      this.autoScroll.x = event.clientX;
      this.autoScroll.y = event.clientY;
    }
  }

  /** The drag ended anywhere (dropped, let go outside, Escape): the scrolling stops. */
  @HostListener('document:dragend')
  @HostListener('document:drop')
  protected onAnyDragEnd(): void {
    this.stopAutoScroll();
  }

  /** Names can be dragged (or tapped, then a day tapped) from the lists on every tab, while the week can be changed. */
  protected readonly teamDraggable = computed(() => this.canEdit());

  protected async onDropOnPerson(event: DragEvent, row: EmployeeRow, dayIndex: number): Promise<void> {
    event.preventDefault();
    const d = this.drag();
    const ok = this.canDropOnPerson(row, dayIndex);
    this.onDragEnd();
    if (d && ok) {
      await this.exchangeDays(d.row, d.dayIndex, row, dayIndex);
    }
  }

  protected async onDropOnStore(event: DragEvent, storeId: number | null, dayIndex: number): Promise<void> {
    event.preventDefault();
    const d = this.drag();
    const ok = this.canDropOnStore(storeId, dayIndex);
    this.onDragEnd();
    if (d && ok && storeId !== null) {
      await this.exchangeDays(d.row, d.dayIndex, d.row, dayIndex, storeId);
    }
  }

  /**
   * The dragged day and the day it was dropped on trade places. With a store (a drop on a store's row), the dragged
   * work day lands at that store. Asks first if the change takes a primary away from their store, changes how many
   * days someone works, or leaves two people from one store off on the same day.
   */
  private async exchangeDays(
    fromRow: EmployeeRow,
    fromIndex: number,
    toRow: EmployeeRow,
    toIndex: number,
    storeId?: number,
  ): Promise<void> {
    const s = this.schedule();
    if (!s) {
      return;
    }
    const from = fromRow.days[fromIndex];
    const to = toRow.days[toIndex];
    const sameCell = fromRow.employeeId === toRow.employeeId && fromIndex === toIndex;
    const day = (i: number) => formatDay(s.dates[i], { weekday: 'long', month: 'short', day: 'numeric' });
    const first = (r: EmployeeRow) => r.employeeName.split(' ')[0];
    const storeName = (id: number | null) => s.stores.find((x) => x.id === id)?.name ?? 'no store';

    // What each person ends up doing.
    const landing = { row: toRow, index: toIndex, type: from.type, storeId: storeId ?? from.storeId };
    const leaving = sameCell ? null : { row: fromRow, index: fromIndex, type: to.type, storeId: to.storeId };

    // 1. Primaries taken away from their store.
    for (const r of [landing, leaving]) {
      if (r && r.type === 'WORK' && !(await this.confirmPrimaryMove(r.row, r.storeId, 'on ' + day(r.index), r.index))) {
        return;
      }
    }

    // 2. Anything else worth a second look.
    const notes: string[] = [];
    if (leaving && fromRow.employeeId !== toRow.employeeId && from.type !== to.type) {
      const delta = (to.type === 'WORK' ? 1 : 0) - (from.type === 'WORK' ? 1 : 0);
      const fromDays = fromRow.scheduledWorkDays + delta;
      const toDays = toRow.scheduledWorkDays - delta;
      notes.push(
        `${first(fromRow)} would work ${fromDays} day${fromDays === 1 ? '' : 's'} and ${first(toRow)} ${toDays} ` +
          `(usually ${fromRow.expectedWorkDays} and ${toRow.expectedWorkDays}).`,
      );
    }
    for (const r of [landing, leaving]) {
      if (!r || r.type === 'WORK' || r.row.homeStoreId == null) {
        continue;
      }
      const date = s.dates[r.index];
      const others = s.rows.filter(
        (x) =>
          x.employeeId !== fromRow.employeeId &&
          x.employeeId !== toRow.employeeId &&
          x.homeStoreId === r.row.homeStoreId &&
          x.days.find((c) => c.date === date)?.type !== 'WORK',
      );
      if (others.length) {
        notes.push(
          `${others.map(first).join(', ')} ${others.length > 1 ? 'are' : 'is'} already off at ${r.row.homeStoreName} on ` +
            `${day(r.index)}, so ${first(r.row)} would be off there too.`,
        );
      }
    }
    if (notes.length) {
      const ok = await this.confirm.ask({
        title: 'Make this change?',
        message: 'This swap changes more than where people work.',
        icon: 'bi-exclamation-triangle',
        tone: 'warning',
        notes,
        confirmText: 'Swap anyway',
      });
      if (!ok) {
        return;
      }
    }

    let message: string;
    if (sameCell) {
      message = `${fromRow.employeeName} moved to ${storeName(storeId ?? null)} on ${day(fromIndex)}.`;
    } else if (storeId !== undefined) {
      message = `${first(fromRow)}'s shift moved to ${storeName(storeId)} on ${day(toIndex)}.`;
    } else if (fromRow.employeeId === toRow.employeeId) {
      message = `${first(fromRow)}'s ${formatDay(s.dates[fromIndex], { weekday: 'long' })} and ${formatDay(s.dates[toIndex], { weekday: 'long' })} swapped.`;
    } else if (fromIndex === toIndex) {
      message = `Swapped ${fromRow.employeeName} and ${toRow.employeeName} on ${formatDay(s.dates[fromIndex], { weekday: 'long' })}.`;
    } else {
      message = `Swapped ${first(fromRow)}'s ${formatDay(s.dates[fromIndex], { weekday: 'long' })} with ${first(toRow)}'s ${formatDay(s.dates[toIndex], { weekday: 'long' })}.`;
    }
    this.run(this.api.exchangeDays(s.id, from.entryId, to.entryId, storeId), message);
  }

  /**
   * Primaries stay at their home store unless a manager deliberately moves them, so ask first.
   * Resolves true when it is fine to go ahead (not a primary, staying home, or the manager confirmed).
   */
  private confirmPrimaryMove(
    row: EmployeeRow,
    storeId: number | null,
    when: string,
    dayIndex: number | null,
  ): Promise<boolean> {
    if (row.storeRole !== 'PRIMARY' || storeId == null || storeId === row.homeStoreId) {
      return Promise.resolve(true);
    }
    const first = row.employeeName.split(' ')[0];
    const home = row.homeStoreName ?? 'their store';
    const to = this.schedule()?.stores.find((x) => x.id === storeId)?.name ?? 'another store';
    const notes = [
      `Generate and Auto-fill never move a primary. This is kept as a manual change.`,
    ];
    if (dayIndex !== null && row.homeStoreId != null) {
      const cov = this.schedule()?.storeCoverage.find((c) => c.storeId === row.homeStoreId);
      if (cov) {
        const left = cov.dailyHeadCount[dayIndex] - 1;
        const min = minOn(cov, dayIndex);
        notes.unshift(
          min > 0
            ? `${home} would have ${left} of ${min} needed that day.`
            : `${home} would have ${left} working that day.`,
        );
      }
    }
    return this.confirm.ask({
      title: `Move ${first} away from ${home}?`,
      message: `${home} loses its primary ${when}.`,
      icon: 'bi-exclamation-triangle',
      tone: 'warning',
      notes,
      confirmText: `Move to ${to}`,
    });
  }

  /** Plain-language description of a cell, e.g. "Work at Oceanside". */
  protected readonly offSources = OFF_SOURCES;

  /** The label for an approved day off (requested, regular, reserved, emergency, by a manager). */
  protected offSource(cell: DayCell): { label: string; icon: string; title: string } {
    return OFF_SOURCES[cell.offSource ?? 'REQUESTED'];
  }

  /** Kinds of day off in the legend (managers and admins; employees just see "Day off"). */
  protected readonly legendSources: OffSource[] = ['REQUESTED', 'REGULAR', 'RESERVED', 'EMERGENCY', 'MANAGER'];

  protected describe(cell: DayCell): string {
    const was = cell.systemLabel ? ` · system had: ${cell.systemLabel}` : '';
    return this.describeNow(cell) + was;
  }

  private describeNow(cell: DayCell): string {
    if (cell.type === 'UNSET') {
      return 'Empty · not placed yet';
    }
    if (cell.type === 'REQUESTED_OFF') {
      return cell.offSource ? `Off · ${this.offSource(cell).title}` : 'Day off';
    }
    if (cell.type !== 'WORK') {
      return this.dayTypeLabels[cell.type];
    }
    const shift = this.shiftHours(cell);
    const where = cell.storeName
      ? `Work at ${cell.storeName}${cell.storeClosed ? ' (store closed that day)' : shift ? ', ' + shift : ''}`
      : 'Work (no store)';
    return cell.autoAssigned ? `${where} (moved automatically)` : where;
  }

  private run(request: ReturnType<ApiService['generateSchedule']>, successMessage?: string, closeEditor = false): void {
    this.working.set(true);
    request.subscribe({
      next: (s) => {
        this.schedule.set(s);
        this.working.set(false);
        if (closeEditor) {
          this.closeEditor();
        }
        if (successMessage) {
          this.toast.success(successMessage);
        }
      },
      error: () => this.working.set(false),
    });
  }

  private syncUrl(): void {
    this.router.navigate([], {
      queryParams: { area: this.areaId(), week: this.weekStart() },
      replaceUrl: true,
    });
  }
}
