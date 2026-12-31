import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { formatDay } from '../../core/date-utils';
import { money, shiftMonth } from '../../core/late-penalty';
import { LateDay, Lateness } from '../../core/models';
import { formatTime } from '../../core/store-hours';
import { ToastService } from '../../core/toast.service';
import { BarItem, BarList } from '../../shared/bar-list';
import { Modal } from '../../shared/modal';

/**
 * One person's late days in a month, in a box: the total, the average and worst day, their own last six months, then
 * each late day (store, opening, clock-in, minutes, amount). Admins excuse a day here, or charge it again. Used from
 * the Payroll list and from the statistics.
 */
@Component({
  selector: 'app-person-lateness',
  imports: [Modal, BarList],
  template: `
    <app-modal [open]="person() !== null" [title]="person()?.name ?? ''" size="lg" (closed)="closed.emit()">
      @if (detail(); as d) {
        <div class="d-flex align-items-end gap-4 mb-3">
          <div>
            <div class="fs-2 fw-bold lh-1" [class.text-danger]="d.total > 0">{{ money(d.total) }}</div>
            <div class="tc-muted mt-1">{{ monthLabel() }} · {{ d.lateDays }} {{ d.lateDays === 1 ? 'day' : 'days' }} late · {{ d.minutes }} min</div>
          </div>
        </div>
        @if (facts(); as f) {
          <div class="d-flex flex-wrap gap-2 mb-3">
            <span class="tc-pill is-amber"><i class="bi bi-stopwatch"></i> {{ f.average }} min on average</span>
            <span class="tc-pill is-red"><i class="bi bi-exclamation-circle"></i> Worst {{ f.worst }} min · {{ format(f.worstDate, { month: 'short', day: 'numeric' }) }}</span>
          </div>
        }
        <!-- Their own last months: getting better, or worse? -->
        <div class="tc-rule mb-3">
          <div class="d-flex align-items-center mb-1">
            <span class="fw-semibold">Last 6 months</span>
            <span class="tc-muted ms-auto">{{ inMoney() ? 'Penalty' : 'Minutes late' }}</span>
          </div>
          @if (trend(); as t) {
            <app-bar-list [items]="bars()" [format]="inMoney() ? 'money' : 'count'" label="Their last months" />
          } @else {
            <div class="text-center py-3"><div class="spinner-border spinner-border-sm text-primary"></div></div>
          }
        </div>
        @for (day of d.days; track day.entryId) {
          <div class="tc-pen-row">
            <div class="flex-grow-1">
              <div class="fw-semibold">{{ format(day.date, { weekday: 'short', month: 'short', day: 'numeric' }) }}</div>
              <div class="tc-muted">
                @if (day.storeName) { {{ day.storeName }} · }@if (day.opensAt) { opens {{ time(day.opensAt) }} · }in {{ time(day.clockIn) }}@if (day.waived && day.note) { · {{ day.note }} }
              </div>
            </div>
            <span class="tc-pill is-amber">{{ day.minutesLate }} min</span>
            @if (day.penalty !== null) {
              <span class="hr-amount" [class.text-danger]="!day.waived" [class.tc-excused]="day.waived" [class.tc-muted]="day.waived">{{ money(day.penalty) }}</span>
              @if (auth.isAdmin()) {
                <button type="button" class="btn btn-sm rounded-pill px-3" [class.btn-outline-success]="!day.waived" [class.btn-outline-danger]="day.waived"
                        [disabled]="busy() !== null" (click)="toggle(day)">
                  {{ day.waived ? 'Charge' : 'Excuse' }}
                </button>
              } @else if (day.waived) {
                <span class="tc-pill is-gray">Excused</span>
              }
            } @else {
              <span class="tc-muted">No charge</span>
            }
          </div>
        } @empty {
          <div class="text-success fw-semibold"><i class="bi bi-check-circle-fill me-1"></i>Never late this month</div>
        }
      } @else {
        <div class="text-center py-4"><div class="spinner-border text-primary"></div></div>
      }
      <ng-container modal-footer>
        <button type="button" class="btn btn-light" (click)="closed.emit()">Close</button>
      </ng-container>
    </app-modal>
  `,
})
export class PersonLateness {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  /** Who to show; null keeps the box closed. */
  readonly person = input<{ employeeId: number; name: string } | null>(null);
  /** The month in view, "2026-12". */
  readonly month = input.required<string>();
  readonly closed = output<void>();
  /** A penalty was excused or charged again: the lists behind need the new totals. */
  readonly changed = output<void>();

  protected readonly detail = signal<Lateness | null>(null);
  protected readonly trend = signal<Lateness[] | null>(null);
  protected readonly busy = signal<number | null>(null);
  protected readonly money = money;
  protected readonly format = formatDay;
  protected readonly time = formatTime;

  protected readonly monthLabel = computed(() => formatDay(`${this.month()}-01`, { month: 'long', year: 'numeric' }));
  protected readonly inMoney = computed(() => (this.trend() ?? []).some((m) => m.total > 0));
  protected readonly bars = computed<BarItem[]>(() =>
    (this.trend() ?? []).map((m, id) => ({
      id,
      label: formatDay(`${m.month}-01`, { month: 'short', year: '2-digit' }),
      value: this.inMoney() ? m.total : m.minutes,
      detail: `${m.lateDays} late ${m.lateDays === 1 ? 'day' : 'days'} · ${m.minutes} min`,
    })));
  /** The month in a few numbers: minutes on an average late day, and the worst day. */
  protected readonly facts = computed(() => {
    const d = this.detail();
    if (!d || !d.days.length) return null;
    const worst = d.days.reduce((a, b) => (b.minutesLate > a.minutesLate ? b : a));
    return { average: Math.round(d.minutes / d.days.length), worst: worst.minutesLate, worstDate: worst.date };
  });

  constructor() {
    // Someone was picked (or the month changed under them): their month, and their last six.
    effect(() => {
      const p = this.person();
      const month = this.month();
      this.detail.set(null);
      this.trend.set(null);
      if (!p) return;
      this.load(p.employeeId, month);
      const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
      forkJoin(months.map((m) => this.api.lateness(p.employeeId, m))).subscribe({
        next: (list) => {
          if (this.person()?.employeeId === p.employeeId && this.month() === month) this.trend.set(list);
        },
        error: () => this.trend.set([]),
      });
    });
  }

  private load(employeeId: number, month: string): void {
    this.api.lateness(employeeId, month).subscribe({
      next: (d) => {
        if (this.person()?.employeeId === employeeId) this.detail.set(d);
      },
      error: () => this.closed.emit(),
    });
  }

  /** Admins: excuse that day's penalty (on record, not counted), or charge it again. */
  protected toggle(day: LateDay): void {
    const p = this.person();
    if (!p || day.penalty == null || this.busy() !== null) return;
    this.busy.set(day.entryId);
    this.api.waivePenalty(day.entryId, !day.waived, null).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success(day.waived ? 'Penalty charged' : 'Penalty excused');
        this.load(p.employeeId, this.month());
        this.changed.emit();
      },
      error: () => this.busy.set(null),
    });
  }
}
