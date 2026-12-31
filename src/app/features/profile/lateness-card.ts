import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { formatDay, today } from '../../core/date-utils';
import { money, ruleSummary } from '../../core/late-penalty';
import { Lateness } from '../../core/models';
import { formatTime } from '../../core/store-hours';

/**
 * A person's own late days and what they cost, month by month, on their "My Pay" page: the total on top, then each
 * day (store, when it opened, when they came, minutes late, the amount or "Excused"), or "Never late".
 */
@Component({
  selector: 'app-lateness-card',
  imports: [FormsModule],
  template: `
    @if (true) {
      <div class="card mb-4">
        <div class="card-header fw-semibold d-flex align-items-center gap-2">
          <i class="bi bi-alarm text-warning"></i><span>Late</span>
          <input type="month" class="form-control form-control-sm w-auto ms-auto" [max]="thisMonth" [ngModel]="month()"
                 (ngModelChange)="setMonth($event)" aria-label="Month" />
        </div>
        @if (failed()) {
          <div class="card-body tc-muted"><i class="bi bi-wifi-off me-1"></i>Couldn't load</div>
        } @else if (!data()) {
          <div class="card-body text-center"><div class="spinner-border spinner-border-sm text-primary"></div></div>
        }
        @if (data(); as d) {
          <div class="card-body">
            <div class="d-flex align-items-end gap-4">
              <div>
                <div class="fs-2 fw-bold lh-1" [class.text-danger]="d.total > 0" [class.text-success]="d.total === 0">{{ money(d.total) }}</div>
                <div class="text-muted-2 small mt-1">{{ d.lateDays }} {{ d.lateDays === 1 ? 'day' : 'days' }} · {{ d.minutes }} min</div>
              </div>
              <span class="badge rounded-pill text-bg-light border ms-auto fw-normal">{{ rule(d) }}</span>
            </div>
            @for (day of d.days; track day.date) {
              <div class="d-flex align-items-center gap-3 border-top py-2" [class.mt-3]="$first">
                <div class="flex-grow-1">
                  <div class="fw-semibold">{{ format(day.date, { weekday: 'short', month: 'short', day: 'numeric' }) }}</div>
                  <div class="text-muted-2 small">
                    @if (day.storeName) { {{ day.storeName }} · }@if (day.opensAt) { opens {{ time(day.opensAt) }} · }in {{ time(day.clockIn) }}
                  </div>
                </div>
                <span class="badge rounded-pill text-bg-warning">{{ day.minutesLate }} min</span>
                @if (day.penalty !== null) {
                  @if (day.waived) {
                    <span class="badge rounded-pill text-bg-secondary" [title]="day.note ?? ''">Excused</span>
                  } @else {
                    <span class="fw-bold text-danger">{{ money(day.penalty) }}</span>
                  }
                }
              </div>
            } @empty {
              <div class="text-success fw-semibold mt-3"><i class="bi bi-check-circle-fill me-1"></i>Never late</div>
            }
          </div>
        }
      </div>
    }
  `,
})
export class LatenessCard implements OnInit {
  private readonly api = inject(ApiService);

  protected readonly thisMonth = today().slice(0, 7);
  protected readonly month = signal(this.thisMonth);
  protected readonly data = signal<Lateness | null>(null);
  protected readonly failed = signal(false);
  protected readonly money = money;
  protected readonly format = formatDay;
  protected readonly time = formatTime;

  ngOnInit(): void {
    this.load();
  }

  protected rule(d: Lateness): string {
    return ruleSummary(d.rule);
  }

  protected setMonth(month: string): void {
    if (!month || month > this.thisMonth) return;
    this.month.set(month);
    this.load();
  }

  private load(): void {
    const month = this.month();
    this.api.myLateness(month).subscribe({
      next: (d) => {
        if (this.month() !== month) return;
        this.data.set(d);
        this.failed.set(false);
      },
      error: () => this.failed.set(true),
    });
  }
}
