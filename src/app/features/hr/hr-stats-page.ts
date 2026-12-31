import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { formatDay, today } from '../../core/date-utils';
import { StatMetric, money, onTimeRate, shiftMonth, statValue, worstFirst } from '../../core/late-penalty';
import { StatGroup, TimeStats } from '../../core/models';
import { BarItem, BarList } from '../../shared/bar-list';
import { PersonLateness } from './person-lateness';

/**
 * Timing statistics, on a page of their own behind Payroll's "Statistics" button, for admins and managers: how
 * punctual people are in a month. One choice at the top (share on time, late days, minutes late or penalty) is what
 * every chart shows: the last six months, the weekdays, the areas, the stores, who needs attention, and everyone by
 * name. Tapping a month, an area or a person goes there.
 */
@Component({
  selector: 'app-hr-stats-page',
  imports: [FormsModule, RouterLink, BarList, PersonLateness],
  templateUrl: './hr-stats-page.html',
})
export class HrStatsPage implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  protected readonly metrics: { id: StatMetric; label: string; icon: string }[] = [
    { id: 'ontime', label: 'On time', icon: 'bi-check-circle' },
    { id: 'late', label: 'Late days', icon: 'bi-alarm' },
    { id: 'minutes', label: 'Minutes', icon: 'bi-stopwatch' },
    { id: 'total', label: 'Penalty', icon: 'bi-cash-coin' },
  ];
  protected readonly metric = signal<StatMetric>('ontime');
  protected readonly format = computed(() => (this.metric() === 'ontime' ? 'percent' : this.metric() === 'total' ? 'money' : 'count'));
  protected readonly metricLabel = computed(() => this.metrics.find((m) => m.id === this.metric())!.label);

  protected readonly areas = signal<{ id: number; name: string }[]>([]);
  protected areaId: number | null = null;
  protected readonly thisMonth = today().slice(0, 7);
  protected readonly month = signal(this.thisMonth);
  protected readonly loading = signal(true);
  protected readonly stats = signal<TimeStats | null>(null);
  /** The month in view and the five before it, oldest first (null while loading). */
  protected readonly months = signal<TimeStats[] | null>(null);
  protected readonly search = signal('');
  protected readonly person = signal<{ employeeId: number; name: string } | null>(null);
  protected readonly money = money;
  protected readonly rate = onTimeRate;

  protected readonly monthLabel = computed(() => formatDay(`${this.month()}-01`, { month: 'long', year: 'numeric' }));

  /** The month in a few numbers. */
  protected readonly summary = computed(() => {
    const s = this.stats();
    if (!s) return null;
    const people = s.people.filter((p) => p.clockIns > 0);
    return {
      onTime: onTimeRate(s),
      clockIns: s.clockIns,
      late: s.late,
      average: s.late > 0 ? Math.round(s.minutes / s.late) : 0,
      total: s.total,
      alwaysOnTime: people.filter((p) => p.late === 0).length,
      people: people.length,
    };
  });
  /** The share on time against the month before: "+3%" / "−5%", and whether that is worse. */
  protected readonly change = computed(() => {
    const m = this.months();
    if (!m || m.length < 2 || m[m.length - 2].clockIns === 0 || m[m.length - 1].clockIns === 0) return null;
    const diff = onTimeRate(m[m.length - 1]) - onTimeRate(m[m.length - 2]);
    return diff === 0 ? null : { text: `${diff > 0 ? '+' : '−'}${Math.abs(diff)}%`, worse: diff < 0 };
  });

  private bars(list: StatGroup[], withSub = false): BarItem[] {
    const metric = this.metric();
    return list.map((g) => ({
      id: g.id,
      label: g.name,
      value: statValue(g, metric),
      detail: `${withSub && g.sub ? g.sub + ' · ' : ''}${g.clockIns} clock-ins · ${onTimeRate(g)}% on time · ${g.late} late · ${g.minutes} min · ${money(g.total)}`,
    }));
  }
  protected readonly trendBars = computed<BarItem[]>(() =>
    (this.months() ?? []).map((s, id) => ({
      id,
      label: formatDay(`${s.month}-01`, { month: 'short', year: '2-digit' }),
      value: statValue({ id, name: '', sub: null, clockIns: s.clockIns, late: s.late, minutes: s.minutes, total: s.total }, this.metric()),
      detail: `${s.clockIns} clock-ins · ${onTimeRate(s)}% on time · ${s.late} late · ${s.minutes} min · ${money(s.total)}`,
    })));
  protected readonly weekdayBars = computed(() => this.bars(this.stats()?.weekdays ?? []));
  protected readonly areaBars = computed(() => this.bars(worstFirst((this.stats()?.areas ?? []).filter((g) => g.clockIns > 0), this.metric())));
  protected readonly storeBars = computed(() => this.bars(worstFirst((this.stats()?.stores ?? []).filter((g) => g.clockIns > 0), this.metric()), true));
  /** The people to look at first: late at least once, worst first for what is in view. */
  protected readonly attentionBars = computed(() =>
    this.bars(worstFirst((this.stats()?.people ?? []).filter((p) => p.late > 0), this.metric()).slice(0, 8), true));

  /** Everyone clocked in that month, A to Z, found by name or NTID. */
  protected readonly everyone = computed(() => {
    const q = this.search().trim().toLowerCase();
    return (this.stats()?.people ?? [])
      .filter((p) => p.clockIns > 0 && (!q || p.name.toLowerCase().includes(q) || (p.sub ?? '').toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  });

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const month = q.get('month');
    if (month && /^\d{4}-\d{2}$/.test(month) && month <= this.thisMonth) this.month.set(month);
    const area = Number(q.get('area'));
    if (this.auth.isAdmin()) {
      this.areaId = area > 0 ? area : null;
      this.api.areas().subscribe((all) => this.areas.set(all.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name }))));
    } else {
      const mine = this.auth.managedAreas().map((a) => ({ id: a.id, name: a.name }));
      this.areas.set(mine);
      this.areaId = mine.some((a) => a.id === area) ? area : this.auth.areaId();
    }
    this.load();
  }

  protected load(): void {
    const month = this.month();
    const areaId = this.areaId;
    const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
    this.loading.set(true);
    this.months.set(null);
    forkJoin(months.map((m) => this.api.timeStats(areaId, m))).subscribe({
      next: (list) => {
        if (this.month() !== month || this.areaId !== areaId) return;
        this.months.set(list);
        this.stats.set(list[list.length - 1]);
        this.loading.set(false);
      },
      error: () => {
        this.stats.set(null);
        this.months.set([]);
        this.loading.set(false);
      },
    });
  }

  protected setMonth(month: string): void {
    if (!month || month > this.thisMonth || month === this.month()) return;
    this.month.set(month);
    this.load();
  }

  protected shiftMonth(by: number): void {
    this.setMonth(shiftMonth(this.month(), by));
  }

  /** A bar of the six months was tapped: that month comes into view. */
  protected pickMonth(index: number): void {
    const m = this.months()?.[index]?.month;
    if (m) this.setMonth(m);
  }

  /** An area's bar was tapped: the page narrows to that area. */
  protected pickArea(id: number): void {
    if (this.areaId === id || !this.areas().some((a) => a.id === id)) return;
    this.areaId = id;
    this.load();
  }

  protected openPerson(id: number): void {
    const p = this.stats()?.people.find((x) => x.id === id);
    if (p) this.person.set({ employeeId: p.id, name: p.name });
  }
}
