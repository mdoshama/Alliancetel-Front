import { Component, DestroyRef, OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LiveService } from '../../core/live.service';
import { addDays, formatDay, formatWeekRange, today, weekStartOf } from '../../core/date-utils';
import { Area, DayCell, DayOffRequest, EmployeeRow, OFF_SOURCES, Schedule, visitsLabel } from '../../core/models';
import { matchesPerson, matchesSearch } from '../../core/paging';
import { formatTime } from '../../core/store-hours';
import { formatPhone } from '../../core/validation';
import { WeekShape, weekShape } from './week-shape';

/** The pages behind the dashboard's cards. */
export type DashView = 'working' | 'off' | 'emergencies' | 'short' | 'work-days';

const VIEWS: { key: DashView; label: string; icon: string }[] = [
  { key: 'working', label: 'Working today', icon: 'bi-person-check' },
  { key: 'off', label: 'Off today', icon: 'bi-moon-stars' },
  { key: 'emergencies', label: 'Emergencies', icon: 'bi-exclamation-octagon' },
  { key: 'short', label: 'Short-staffed', icon: 'bi-shop-window' },
  { key: 'work-days', label: 'Work days', icon: 'bi-calendar-week' },
];

/** One person in one area on one day (working or off today). */
interface PersonToday {
  row: EmployeeRow;
  cell: DayCell;
  area: Area;
}

/** One person's week: the days worked against the days they work, and how that compares. */
interface PersonWeek {
  row: EmployeeRow;
  area: Area;
  worked: number;
  off: number;
  shape: WeekShape;
}

/** A week with no day off is the one that matters most; then extra days, fewer days, as planned. */
const SHAPE_ORDER: Record<WeekShape, number> = { 'none-off': 0, extra: 1, fewer: 2, ok: 3 };

/**
 * The real data behind each dashboard card, on a page of its own: who is working today and where, who is off and
 * why, the emergencies waiting, the days a store is short, and how many days everyone works this week (people with
 * no day off first, in red). Every list can be searched by name, NTID, phone or store.
 */
@Component({
  selector: 'app-dashboard-detail-page',
  imports: [FormsModule, RouterLink],
  templateUrl: './dashboard-detail-page.html',
})
export class DashboardDetailPage implements OnInit {
  /** From the address: /dashboard/working, /dashboard/off… */
  readonly view = input<string>();

  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly auth = inject(AuthService);

  protected readonly views = VIEWS;
  protected readonly format = formatDay;
  protected readonly visitsLabel = visitsLabel;
  protected readonly formatPhone = formatPhone;
  protected readonly offSources = OFF_SOURCES;
  protected readonly today = today();
  protected readonly thisMonday = weekStartOf(this.today);
  protected readonly nextMonday = addDays(this.thisMonday, 7);

  protected readonly current = computed<DashView>(() => {
    const v = this.view() as DashView;
    return VIEWS.some((x) => x.key === v) ? v : 'working';
  });
  protected readonly currentView = computed(() => VIEWS.find((v) => v.key === this.current())!);

  protected readonly loaded = signal(false);
  protected readonly areas = signal<Area[]>([]);
  /** Each area's schedule, this week and next (null = not made). */
  private readonly schedules = signal<{ area: Area; thisWeek: Schedule | null; nextWeek: Schedule | null }[]>([]);
  protected readonly emergencies = signal<DayOffRequest[]>([]);

  protected readonly search = signal('');
  /** Admins with several areas can look at one. */
  protected readonly areaId = signal<number | null>(null);
  /** Work days: this week or the coming one. */
  protected readonly week = signal<'this' | 'next'>('this');
  /** Work days: everyone, or one group. */
  protected readonly shape = signal<WeekShape | 'all'>('all');

  private readonly reset = effect(() => {
    // Another card's page: start with a clean search.
    this.current();
    this.search.set('');
    this.shape.set('all');
  });

  ngOnInit(): void {
    this.load();
    this.live.on(['dayoff', 'schedule', 'people'], this.destroyRef, () => this.load());
  }

  private load(): void {
    this.api.areas().subscribe({
      next: (all) => {
        const active = all.filter((a) => a.active).sort((a, b) => a.name.localeCompare(b.name));
        const mine = this.auth.isAdmin() ? active : active.filter((a) => a.id === this.auth.areaId());
        this.areas.set(mine);
        if (mine.length === 0) {
          this.schedules.set([]);
          this.loaded.set(true);
          return;
        }
        forkJoin(mine.map((area) => forkJoin({
          thisWeek: this.api.schedule(area.id, this.thisMonday).pipe(catchError(() => of(null))),
          nextWeek: this.api.schedule(area.id, this.nextMonday).pipe(catchError(() => of(null))),
        }))).subscribe((res) => {
          this.schedules.set(res.map((r, i) => ({ area: mine[i], ...r })));
          this.loaded.set(true);
        });
      },
      error: () => this.loaded.set(true),
    });
    this.api.dayOffRequestsPage({ status: 'PENDING', emergency: true, from: this.thisMonday, page: 0, size: 200 }).subscribe({
      next: (p) => this.emergencies.set(p.content),
      error: () => undefined,
    });
  }

  protected go(view: DashView): void {
    void this.router.navigate(['/dashboard', view]);
  }

  // ---------- The data, before searching ----------

  private readonly inArea = computed(() => {
    const id = this.areaId();
    return this.schedules().filter((s) => id === null || s.area.id === id);
  });

  private today_(working: boolean): PersonToday[] {
    const out: PersonToday[] = [];
    for (const s of this.inArea()) {
      const i = s.thisWeek ? s.thisWeek.dates.indexOf(this.today) : -1;
      if (!s.thisWeek || i < 0) continue;
      for (const row of s.thisWeek.rows) {
        const cell = row.days[i];
        if (!cell || cell.type === 'UNSET') continue;
        if ((cell.type === 'WORK') === working) out.push({ row, cell, area: s.area });
      }
    }
    return out.sort((a, b) => a.row.employeeName.localeCompare(b.row.employeeName));
  }

  protected readonly workingAll = computed(() => this.today_(true));
  protected readonly offAll = computed(() => this.today_(false));

  protected readonly emergenciesAll = computed(() => {
    const id = this.areaId();
    return this.emergencies().filter((r) => id === null || r.areaId === id);
  });

  protected readonly gapsAll = computed(() =>
    this.inArea().flatMap((s) => (s.thisWeek?.coverageGaps ?? [])
      .filter((g) => g.date >= this.today)
      .map((g) => ({ gap: g, area: s.area, color: s.thisWeek!.stores.find((x) => x.id === g.storeId)?.color ?? null })))
      .sort((a, b) => a.gap.date.localeCompare(b.gap.date) || a.gap.storeName.localeCompare(b.gap.storeName)),
  );

  /** The week looked at on the Work days page, and whether any area has it. */
  protected readonly weekMonday = computed(() => (this.week() === 'this' ? this.thisMonday : this.nextMonday));
  protected readonly weekLabel = computed(() => formatWeekRange(this.weekMonday()));
  protected readonly weekDates = computed(() => Array.from({ length: 7 }, (_, i) => addDays(this.weekMonday(), i)));

  protected readonly weekAll = computed<PersonWeek[]>(() => {
    const out: PersonWeek[] = [];
    for (const s of this.inArea()) {
      const sched = this.week() === 'this' ? s.thisWeek : s.nextWeek;
      if (!sched) continue;
      for (const row of sched.rows) out.push({ row, area: s.area, ...weekShape(row) });
    }
    return out.sort((a, b) => SHAPE_ORDER[a.shape] - SHAPE_ORDER[b.shape] || b.worked - a.worked
      || a.row.employeeName.localeCompare(b.row.employeeName));
  });
  protected readonly weekMade = computed(() => this.inArea().some((s) => (this.week() === 'this' ? s.thisWeek : s.nextWeek)));

  protected readonly shapeCounts = computed(() => {
    const c: Record<WeekShape, number> = { 'none-off': 0, extra: 0, fewer: 0, ok: 0 };
    for (const p of this.weekAll()) c[p.shape]++;
    return c;
  });
  protected readonly shapes: { key: WeekShape | 'all'; label: string }[] = [
    { key: 'all', label: 'Everyone' },
    { key: 'none-off', label: 'No day off' },
    { key: 'extra', label: 'Extra days' },
    { key: 'fewer', label: 'Fewer days' },
    { key: 'ok', label: 'As planned' },
  ];
  protected readonly shapeLabel: Record<WeekShape, string> = {
    'none-off': 'No day off', extra: 'Extra day', fewer: 'Fewer days', ok: 'As planned',
  };

  // ---------- Searched ----------

  private hit(name: string, code: string | null | undefined, phone: string | null | undefined, ...more: (string | null | undefined)[]): boolean {
    const q = this.search();
    return q.trim() === '' || matchesPerson(q, name, code, phone) || matchesSearch(q, name, code, ...more);
  }

  protected readonly working = computed(() => this.workingAll().filter((p) =>
    this.hit(p.row.employeeName, p.row.employeeCode, p.row.phone, p.cell.storeName, p.area.name)));
  protected readonly off = computed(() => this.offAll().filter((p) =>
    this.hit(p.row.employeeName, p.row.employeeCode, p.row.phone, p.row.homeStoreName, p.area.name, this.offReason(p.cell))));
  protected readonly emergencyList = computed(() => this.emergenciesAll().filter((r) =>
    this.hit(r.employeeName, r.employeeCode, r.employeePhone, r.areaName, r.reason)));
  protected readonly gaps = computed(() => this.gapsAll().filter((g) =>
    this.hit(g.gap.storeName, null, null, g.area.name, formatDay(g.gap.date, { weekday: 'long' }))));
  protected readonly weekPeople = computed(() => this.weekAll().filter((p) =>
    (this.shape() === 'all' || p.shape === this.shape())
    && this.hit(p.row.employeeName, p.row.employeeCode, p.row.phone, p.row.homeStoreName, p.area.name)));

  /** The number in the page's heading: everything behind the card (not narrowed by the search). */
  protected readonly total = computed(() => {
    switch (this.current()) {
      case 'working': return this.workingAll().length;
      case 'off': return this.offAll().length;
      case 'emergencies': return this.emergenciesAll().length;
      case 'short': return this.gapsAll().length;
      default: return this.shapeCounts()['none-off'];
    }
  });
  protected readonly shown = computed(() => {
    switch (this.current()) {
      case 'working': return this.working().length;
      case 'off': return this.off().length;
      case 'emergencies': return this.emergencyList().length;
      case 'short': return this.gaps().length;
      default: return this.weekPeople().length;
    }
  });
  protected readonly hasToday = computed(() => this.inArea().some((s) => !!s.thisWeek));

  protected readonly subtitle = computed(() => {
    const day = formatDay(this.today, { weekday: 'long', month: 'long', day: 'numeric' });
    switch (this.current()) {
      case 'working': return day;
      case 'off': return day;
      case 'emergencies': return 'Waiting for a decision';
      case 'short': return `This week · ${formatWeekRange(this.thisMonday)}`;
      default: return `People with no day off ${this.week() === 'this' ? 'this week' : 'next week'}`;
    }
  });

  // ---------- For the rows ----------

  protected hours(c: DayCell): string {
    if (c.storeClosed) return 'Closed';
    return c.opensAt && c.closesAt ? `${formatTime(c.opensAt)} – ${formatTime(c.closesAt)}` : '';
  }

  /** Why they're off, in a word or two. */
  protected offReason(c: DayCell): string {
    return c.offSource ? OFF_SOURCES[c.offSource].label : 'Day off';
  }

  protected initials(name: string): string {
    const parts = name.trim().split(/\s+/);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  protected multiArea(): boolean {
    return this.auth.isAdmin() && this.areas().length > 1;
  }
}
