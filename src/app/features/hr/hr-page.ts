import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { formatDay, today } from '../../core/date-utils';
import { money, penaltiesCsv, ruleSummary, shiftMonth } from '../../core/late-penalty';
import { PenaltyRule, PenaltyTotal } from '../../core/models';
import { downloadBlob } from '../../core/schedule-pdf';
import { ToastService } from '../../core/toast.service';
import { PenaltyRuleForm } from './penalty-rule-form';
import { PersonLateness } from './person-lateness';

type Tab = 'penalty' | 'base' | 'commission';
type Sort = 'name' | 'total' | 'days' | 'minutes';

/**
 * HR: payroll, for admins and managers (managers see the areas they manage). Three parts: base pay, commission and
 * penalties. For now only penalties are here, kept simple: the amount per minute late (admins), the month's totals,
 * and the late penalties by employee with each person's late days behind their line and a CSV for payroll. The
 * charts and comparisons are on their own page, behind "Statistics". Base pay and commission come next.
 */
@Component({
  selector: 'app-hr-page',
  imports: [FormsModule, RouterLink, PenaltyRuleForm, PersonLateness],
  templateUrl: './hr-page.html',
})
export class HrPage implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  protected readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'penalty', label: 'Penalty', icon: 'bi-alarm' },
    { id: 'base', label: 'Base pay', icon: 'bi-cash-stack' },
    { id: 'commission', label: 'Commission', icon: 'bi-graph-up-arrow' },
  ];
  protected readonly tab = signal<Tab>('penalty');

  /** Areas to pick from: every active area for admins (and "All areas"), the areas they manage for managers. */
  protected readonly areas = signal<{ id: number; name: string }[]>([]);
  protected areaId: number | null = null;
  protected readonly thisMonth = today().slice(0, 7);
  protected readonly month = signal(this.thisMonth);
  protected readonly search = signal('');
  protected readonly loading = signal(true);
  protected readonly list = signal<PenaltyTotal[]>([]);
  protected readonly rule = signal<PenaltyRule | null>(null);
  protected readonly money = money;

  /** The list's order: A to Z (like every list of people in the app), or the most penalty, days or minutes first. */
  protected readonly sort = signal<Sort>('name');
  protected readonly sorts: { id: Sort; label: string }[] = [
    { id: 'name', label: 'A–Z' },
    { id: 'total', label: 'Penalty' },
    { id: 'days', label: 'Days' },
    { id: 'minutes', label: 'Minutes' },
  ];
  protected readonly rows = computed(() => {
    const q = this.search().trim().toLowerCase();
    const by = this.sort();
    const value = (p: PenaltyTotal) => (by === 'days' ? p.lateDays : by === 'minutes' ? p.minutes : p.total);
    const byName = (a: PenaltyTotal, b: PenaltyTotal) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return this.list()
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.employeeCode.toLowerCase().includes(q))
      .sort((a, b) => (by === 'name' ? 0 : value(b) - value(a)) || byName(a, b));
  });
  protected readonly totals = computed(() => {
    const list = this.list();
    return {
      total: list.reduce((n, p) => n + p.total, 0),
      people: list.length,
      days: list.reduce((n, p) => n + p.lateDays, 0),
      minutes: list.reduce((n, p) => n + p.minutes, 0),
      waived: list.reduce((n, p) => n + p.waived, 0),
    };
  });
  protected readonly ruleText = computed(() => ruleSummary(this.rule()));
  protected readonly monthLabel = computed(() => formatDay(`${this.month()}-01`, { month: 'long', year: 'numeric' }));

  /** The person whose late days are open. */
  protected readonly person = signal<PenaltyTotal | null>(null);

  ngOnInit(): void {
    if (this.auth.isAdmin()) {
      this.api.areas().subscribe((all) => this.areas.set(all.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name }))));
    } else {
      this.areas.set(this.auth.managedAreas().map((a) => ({ id: a.id, name: a.name })));
      this.areaId = this.auth.areaId();
    }
    this.api.penaltyRule().subscribe((r) => this.rule.set(r));
    this.load();
  }

  protected load(): void {
    const month = this.month();
    const areaId = this.areaId;
    this.loading.set(true);
    this.api.penalties(areaId, month).subscribe({
      next: (list) => {
        if (this.month() !== month || this.areaId !== areaId) return;
        this.list.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.list.set([]);
        this.loading.set(false);
      },
    });
  }

  protected setMonth(month: string): void {
    if (!month || month > this.thisMonth) return;
    this.month.set(month);
    this.load();
  }

  protected shiftMonth(by: number): void {
    this.setMonth(shiftMonth(this.month(), by));
  }

  protected areaName(): string {
    return this.areaId == null ? 'All areas' : (this.areas().find((a) => a.id === this.areaId)?.name ?? '');
  }

  protected initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  }

  /** For payroll: the month's list as a CSV. */
  protected async downloadCsv(): Promise<void> {
    const area = this.areaName().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'All-areas';
    try {
      await downloadBlob(new Blob([penaltiesCsv(this.list())], { type: 'text/csv' }), `AllianceTel-Late-penalties-${area}-${this.month()}.csv`);
    } catch {
      this.toast.error("Couldn't create the file. Please try again.");
    }
  }
}
